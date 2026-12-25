import "server-only";
import { addDays, todayInTz } from "@/lib/dates";
import {
  HOURLY_DAYS,
  dayInterval,
  hourInterval,
  parseDays,
  parseHours,
  productDue,
  salesTargets,
  windowFor,
  type OrderMetric,
  type SalesLink,
  type SalesProfile,
  type SalesTarget,
  type SyncProblem,
  type SyncState,
} from "@/lib/sales/rules";
import { SpApiError, spRequest, type SpAccount } from "@/lib/spapi/client";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Reads total sales (ads + organic) for every linked brand from the Sales API's getOrderMetrics, which
 * the Inventory and Order Tracking role covers in every region. First each brand's account by day and by
 * hour, then its products by day with the time left. Read-only; no order or buyer details are involved.
 */

/** Amazon allows 15 calls at once, then one every two seconds. */
const BURST = 12;
const PACE_MS = 2_100;
/** One call can spend this long on retries, so don't start another closer to the deadline. */
const MARGIN_MS = 20_000;
const MISSING = new Set(["42P01", "42883", "PGRST205", "PGRST202"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type SalesSyncResult = { accounts: number; products: number; pending: number; errors: string[]; skipped?: string };

type Granularity = "Day" | "Hour";

/** One seller account's calls: paced, and stopped for this run once Amazon throttles it or refuses access. */
class AccountReader {
  private readonly account: SpAccount;
  private readonly deadline: number;
  private calls = 0;
  stopped = false;

  constructor(account: SpAccount, deadline: number) {
    this.account = account;
    this.deadline = deadline;
  }

  outOfTime() {
    return this.stopped || Date.now() + MARGIN_MS > this.deadline;
  }

  async metrics(t: SalesTarget, granularity: Granularity, interval: string, asin?: string): Promise<OrderMetric[]> {
    if (this.calls++ >= BURST) await sleep(PACE_MS);
    const q = new URLSearchParams({ marketplaceIds: t.marketplace, interval, granularity, granularityTimeZone: t.timezone, ...(asin ? { asin } : {}) });
    const res = await spRequest<{ payload?: OrderMetric[] }>(this.account, `/sales/v1/orderMetrics?${q}`, { deadline: this.deadline });
    // Without a payload nothing was read: storing it would turn an unknown into zero sales.
    if (!Array.isArray(res?.payload)) throw new Error("order metrics: no payload");
    return res.payload;
  }
}

const problemOf = (e: unknown): SyncProblem => (e instanceof SpApiError && e.status === 403 ? "denied" : "failed");
/** Throttled or out of time: nothing is wrong with the brand, the next run carries on. */
const postponed = (e: unknown) => (e instanceof SpApiError && e.status === 429) || (e instanceof Error && e.name === "TimeoutError");

export async function syncSales(opts: { deadline: number; now?: Date }): Promise<SalesSyncResult> {
  const db = createAdminClient();
  const now = opts.now ?? new Date();
  const result: SalesSyncResult = { accounts: 0, products: 0, pending: 0, errors: [] };

  const [linkRows, profileRows, probe] = await Promise.all([
    db.from("brand_sp_links").select("brand_slug, marketplace_id, account:sp_accounts(id, region, refresh_token)"),
    db.from("amazon_profiles").select("brand_slug, marketplace_id, timezone, account_info_id, account_type, account:amazon_accounts(region)").eq("enabled", true).not("brand_slug", "is", null),
    db.from("sales_sync").select("brand_slug").limit(1),
  ]);
  if (probe.error && MISSING.has(probe.error.code)) return { ...result, skipped: "migration 0018 has not been run" };
  for (const r of [linkRows, profileRows, probe]) if (r.error) throw new Error(r.error.message);

  const one = <T>(v: T | T[]): T => (Array.isArray(v) ? v[0] : v);
  const accounts = new Map<string, SpAccount>();
  const links = (linkRows.data ?? []).map((r): SalesLink => {
    const a = one(r.account) as SpAccount;
    accounts.set(a.id, a);
    return { brand: r.brand_slug as string, accountId: a.id, region: a.region, marketplace: r.marketplace_id as string };
  });
  const profiles = (profileRows.data ?? []).map(
    (p): SalesProfile => ({
      brand: p.brand_slug as string,
      marketplace: p.marketplace_id as string | null,
      timezone: p.timezone as string,
      region: (one(p.account) as { region: string }).region,
      sellerId: p.account_info_id as string | null,
      type: p.account_type as string | null,
    }),
  );
  const targets = salesTargets(links, profiles);

  const readers = new Map([...accounts.values()].map((a) => [a.id, new AccountReader(a, opts.deadline)]));
  const note = async (t: SalesTarget, asin: string, problem: SyncProblem) => {
    const { error } = await db
      .from("sales_sync")
      .upsert({ brand_slug: t.brand, marketplace_id: t.marketplace, asin, sp_account_id: t.accountId, problem, tried_at: new Date().toISOString() }, { onConflict: "brand_slug,marketplace_id,asin" });
    if (error) throw new Error(error.message);
  };
  const states = new Map<string, Map<string, SyncState>>();
  const denied = new Set<string>();
  const stateKey = (t: SalesTarget) => `${t.brand}|${t.marketplace}`;

  // A brand that was unlinked, or an ad profile that was turned off: its totals would only go stale.
  const { data: stored, error: storedError } = await db.from("sales_sync").select("brand_slug, marketplace_id").eq("asin", "");
  if (storedError) throw new Error(storedError.message);
  for (const s of stored ?? []) if (!targets.some((t) => t.brand === s.brand_slug && t.marketplace === s.marketplace_id)) await clear(s.brand_slug, s.marketplace_id);

  // The brand's account, by day and by hour.
  for (const t of targets) {
    const reader = readers.get(t.accountId)!;
    try {
      let state = await loadStates(t);
      // Linked to another seller account since: nothing read from the old one may stay.
      if ([...state.values()].some((s) => s.accountId !== t.accountId)) {
        await clear(t.brand, t.marketplace);
        state = new Map();
      }
      states.set(stateKey(t), state);
      if (t.problem) {
        await clear(t.brand, t.marketplace, "");
        await note(t, "", t.problem);
        continue;
      }
      if (reader.outOfTime()) {
        result.pending++;
        continue;
      }
      const today = todayInTz(t.timezone, now);
      const w = windowFor(state.get(""), t.accountId, today);
      const days = parseDays(await reader.metrics(t, "Day", dayInterval(w.from, w.to, t.timezone)), w.from, w.to, t.timezone);
      await store("store_sales_daily", { p_brand: t.brand, p_marketplace: t.marketplace, p_asin: "", p_account: t.accountId, p_from: w.from, p_to: w.to, p_rows: days });
      const hourFrom = addDays(today, -HOURLY_DAYS);
      const h = hourInterval(hourFrom, now, t.timezone);
      if (h) {
        const hours = parseHours(await reader.metrics(t, "Hour", h.interval), hourFrom, h.end, t.timezone);
        await store("store_sales_hourly", { p_brand: t.brand, p_marketplace: t.marketplace, p_account: t.accountId, p_from: hourFrom, p_rows: hours });
      }
      result.accounts++;
    } catch (e) {
      if (postponed(e)) reader.stopped = true;
      if (problemOf(e) === "denied") denied.add(stateKey(t));
      console.error("total sales sync failed", t.brand, t.marketplace, e);
      result.errors.push(`${t.brand} ${t.marketplace}: ${e instanceof SpApiError ? `Amazon answered ${e.status}` : "failed"}`);
      if (!postponed(e)) await note(t, "", problemOf(e)).catch((err: unknown) => console.error("couldn't record the sales problem", t.brand, err));
    }
  }

  // Products, one call each. Brands take turns, so a large catalog doesn't hold up the others.
  const queues: Array<{ t: SalesTarget; asins: string[] }> = [];
  for (const t of targets) {
    if (t.problem && t.problem !== "shared") continue;
    const state = states.get(stateKey(t));
    if (!state || denied.has(stateKey(t))) continue;
    const { data, error } = await db.rpc("sales_products", { p_brand: t.brand });
    if (error) throw new Error(error.message);
    const today = todayInTz(t.timezone, now);
    const asins = ((data ?? []) as Array<{ marketplace_id: string; asin: string }>)
      .filter((r) => r.marketplace_id === t.marketplace && productDue(state.get(r.asin), t.accountId, today, now))
      .map((r) => r.asin)
      .sort((a, b) => (state.get(a)?.triedAt ?? "").localeCompare(state.get(b)?.triedAt ?? ""));
    queues.push({ t, asins });
  }
  while (queues.some((q) => q.asins.length)) {
    let progressed = false;
    for (const { t, asins } of queues) {
      const reader = readers.get(t.accountId)!;
      if (!asins.length || reader.outOfTime()) continue;
      const asin = asins.shift()!;
      progressed = true;
      try {
        const w = windowFor(states.get(stateKey(t))!.get(asin), t.accountId, todayInTz(t.timezone, now));
        const days = parseDays(await reader.metrics(t, "Day", dayInterval(w.from, w.to, t.timezone), asin), w.from, w.to, t.timezone);
        const sold = days.filter((d) => d.sales || d.units || d.orders);
        await store("store_sales_daily", { p_brand: t.brand, p_marketplace: t.marketplace, p_asin: asin, p_account: t.accountId, p_from: w.from, p_to: w.to, p_rows: sold });
        result.products++;
      } catch (e) {
        if (postponed(e) || problemOf(e) === "denied") reader.stopped = true;
        console.error("product sales sync failed", t.brand, asin, e);
        result.errors.push(`${t.brand} ${asin}: ${e instanceof SpApiError ? `Amazon answered ${e.status}` : "failed"}`);
        if (!postponed(e)) await note(t, asin, problemOf(e)).catch((err: unknown) => console.error("couldn't record the sales problem", t.brand, asin, err));
      }
    }
    if (!progressed) break;
  }
  result.pending += queues.reduce((n, q) => n + q.asins.length, 0);
  return result;

  async function store(fn: string, args: Record<string, unknown>) {
    const { error } = await db.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
  }

  /** Forget a brand's sales in a marketplace: everything, or only the account's own totals (asin ''). */
  async function clear(brand: string, marketplace: string, asin?: string) {
    const rows = (table: string) => db.from(table).delete().eq("brand_slug", brand).eq("marketplace_id", marketplace);
    const done = await Promise.all([
      rows("sales_hourly"),
      ...["sales_daily", "sales_sync"].map((table) => (asin === undefined ? rows(table) : rows(table).eq("asin", asin))),
    ]);
    for (const r of done) if (r.error) throw new Error(r.error.message);
  }

  /** What is stored for a brand's marketplace, by product ('' = the account). */
  async function loadStates(t: SalesTarget): Promise<Map<string, SyncState>> {
    const out = new Map<string, SyncState>();
    for (let page = 0; ; page++) {
      const { data, error } = await db
        .from("sales_sync")
        .select("asin, sp_account_id, from_date, through_date, problem, tried_at")
        .eq("brand_slug", t.brand)
        .eq("marketplace_id", t.marketplace)
        .order("asin")
        .range(page * 1000, page * 1000 + 999);
      if (error) throw new Error(error.message);
      for (const r of data ?? [])
        out.set(r.asin as string, { accountId: r.sp_account_id, from: r.from_date, through: r.through_date, problem: r.problem, triedAt: r.tried_at });
      if ((data ?? []).length < 1000) return out;
    }
  }
}

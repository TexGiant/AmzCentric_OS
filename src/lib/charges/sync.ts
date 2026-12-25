import "server-only";
import { HISTORY_DAYS, chargesFrom, daysToRead, type FinancialEvents } from "@/lib/charges/rules";
import { addDays, todayInTz } from "@/lib/dates";
import { SpApiError, spRequest, type SpAccount, type SpRegion } from "@/lib/spapi/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { zonedToUtc } from "@/lib/team/rules";

/*
 * Reads what Amazon charged each linked seller account, one day at a time (Finances API v0,
 * listFinancialEvents). A day per call matters: service fees such as storage carry no date of their own.
 *
 * Role: Amazon Fulfillment is enough in North America and the Far East; Europe needs Finance and
 * Accounting. Amazon removes this operation on 27 August 2027. Its replacement (listTransactions,
 * v2024-06-19) needs Finance and Accounting everywhere.
 */

const REGION_TZ: Record<SpRegion, string> = { NA: "America/Los_Angeles", EU: "Europe/London", FE: "Asia/Tokyo" };
/** Amazon allows 30 calls at once, then one every two seconds. */
const BURST = 25;
const PACE_MS = 2_100;
/** Don't start another call this close to the deadline. */
const MARGIN_MS = 5_000;
/** After Amazon refuses access, ask again a few times a day. */
const DENIED_RETRY_MS = 6 * 3_600_000;
const MISSING = new Set(["42P01", "PGRST205", "PGRST202"]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Page = { payload?: { NextToken?: string; FinancialEvents?: FinancialEvents } };

export type ChargesResult = { days: number; pending: number; errors: string[]; skipped?: string };

/** Read the days that are missing or due another look, for every linked account, until `deadline` (ms since epoch). */
export async function syncCharges(opts: { deadline: number }): Promise<ChargesResult> {
  const db = createAdminClient();
  const result: ChargesResult = { days: 0, pending: 0, errors: [] };
  const [linked, problems] = await Promise.all([
    db.from("brand_sp_links").select("account:sp_accounts(id, region, refresh_token)"),
    db.from("sp_charge_sync").select("sp_account_id, denied, failed_at"),
  ]);
  if (problems.error && MISSING.has(problems.error.code)) return { ...result, skipped: "migration 0017 has not been run" };
  for (const r of [linked, problems]) if (r.error) throw new Error(r.error.message);

  const accounts = new Map<string, SpAccount>();
  for (const r of linked.data ?? []) {
    const a = (Array.isArray(r.account) ? r.account[0] : r.account) as SpAccount;
    accounts.set(a.id, a);
  }
  const waiting = new Set((problems.data ?? []).filter((p) => p.denied && Date.now() - Date.parse(p.failed_at) < DENIED_RETRY_MS).map((p) => p.sp_account_id as string));
  const queue = [...accounts.values()].filter((a) => !waiting.has(a.id));

  for (const [i, account] of queue.entries()) {
    // Share the time left, so one busy account doesn't keep the others from being read.
    const deadline = Date.now() + (opts.deadline - Date.now()) / (queue.length - i);
    try {
      const r = await syncAccount(account, deadline);
      result.days += r.days;
      result.pending += r.pending;
      const { error } = await db.from("sp_charge_sync").delete().eq("sp_account_id", account.id);
      if (error) throw new Error(error.message);
    } catch (e) {
      console.error("amazon charges sync failed", account.id, e);
      const denied = e instanceof SpApiError && e.status === 403;
      const message = e instanceof SpApiError ? `Amazon answered ${e.status}` : e instanceof Error ? e.message : String(e);
      result.errors.push(`${account.id}: ${message}`);
      const { error } = await db.from("sp_charge_sync").upsert({ sp_account_id: account.id, denied, error: message.slice(0, 300), failed_at: new Date().toISOString() });
      if (error) console.error("couldn't record the charges problem", account.id, error);
    }
  }
  return result;
}

async function syncAccount(account: SpAccount, deadline: number): Promise<{ days: number; pending: number }> {
  const db = createAdminClient();
  const tz = REGION_TZ[account.region];
  const today = todayInTz(tz);
  const { data, error } = await db.from("sp_charge_days").select("day, fetched_at").eq("sp_account_id", account.id).gte("day", addDays(today, -HISTORY_DAYS));
  if (error) throw new Error(error.message);
  const todo = daysToRead(today, new Map((data ?? []).map((d) => [d.day as string, todayInTz(tz, new Date(d.fetched_at as string))])));

  let calls = 0;
  let done = 0;
  for (const day of todo) {
    const pages: FinancialEvents[] = [];
    let token: string | undefined;
    do {
      if (calls >= BURST) await sleep(PACE_MS);
      if (Date.now() + MARGIN_MS > deadline) return { days: done, pending: todo.length - done };
      const q = new URLSearchParams({
        PostedAfter: zonedToUtc(day, "00:00", tz).toISOString(),
        PostedBefore: zonedToUtc(addDays(day, 1), "00:00", tz).toISOString(),
        MaxResultsPerPage: "100",
        ...(token ? { NextToken: token } : {}),
      });
      calls++;
      let res: Page;
      try {
        res = await spRequest<Page>(account, `/finances/v0/financialEvents?${q}`, { deadline });
      } catch (e) {
        // Throttled or out of time: this day isn't stored, so the next run starts with it again.
        if ((e instanceof SpApiError && e.status === 429) || (e instanceof Error && e.name === "TimeoutError")) {
          console.warn("amazon charges postponed", account.id, day);
          return { days: done, pending: todo.length - done };
        }
        throw e;
      }
      if (res.payload?.FinancialEvents) pages.push(res.payload.FinancialEvents);
      token = res.payload?.NextToken || undefined;
    } while (token);

    const { rows, unknown } = chargesFrom(pages);
    if (unknown.length) console.warn("amazon charges: event types not counted", unknown);
    const { error: failed } = await db.rpc("store_sp_charges", {
      p_account: account.id,
      p_day: day,
      p_rows: rows.map((r) => ({ currency: r.currency, marketplace: r.marketplace, kind: r.kind, type: r.type, on_refund: r.onRefund, sku: r.sku, amount: r.amount, units: r.units })),
    });
    if (failed) throw new Error(failed.message);
    done++;
  }
  return { days: done, pending: 0 };
}

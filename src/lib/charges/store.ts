import "server-only";
import { MARKETPLACES, forMarketplace, type ChargeKind, type ChargeRow, type FeePreview } from "@/lib/charges/rules";
import { demoSource } from "@/lib/data/demo";
import { daysBetween } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { US_MARKETPLACE } from "@/lib/spapi/client";
import { createAdminClient } from "@/lib/supabase/admin";

/** Amazon charges for one brand and range (service role: callers check the "fees" permission and the brand first). */

export type ChargesData = {
  /** Migrations 0012 and 0017 ran. */
  ready: boolean;
  linked: boolean;
  /** False when the brand's marketplace isn't in MARKETPLACES yet, so its currency is unknown. */
  supported: boolean;
  currency: string;
  /** Other brands on the same seller account and marketplace: Amazon doesn't split charges by brand. */
  sharedWith: string[];
  problem: { denied: boolean; error: string } | null;
  now: ChargeRow[];
  prev: ChargeRow[];
  /** Days of the range read from Amazon so far. */
  daysRead: number;
  prevDaysRead: number;
  preview: FeePreview[];
};
type RangeDates = { from: string; to: string; prevFrom: string; prevTo: string };

const MISSING = new Set(["42P01", "PGRST205", "PGRST202"]);
type R = Record<string, unknown>;
const orNull = (v: unknown) => (v == null ? null : Number(v));

async function supabaseData(brand: string, r: RangeDates): Promise<ChargesData> {
  const db = createAdminClient();
  const empty: ChargesData = { ready: true, linked: false, supported: true, currency: "USD", sharedWith: [], problem: null, now: [], prev: [], daysRead: 0, prevDaysRead: 0, preview: [] };
  const link = await db.from("brand_sp_links").select("sp_account_id, marketplace_id").eq("brand_slug", brand).maybeSingle();
  if (link.error && MISSING.has(link.error.code)) return { ...empty, ready: false };
  if (link.error) throw new Error(link.error.message);
  if (!link.data) return empty;
  const account = link.data.sp_account_id as string;
  const marketplace = link.data.marketplace_id as string;
  if (!MARKETPLACES[marketplace]) return { ...empty, linked: true, supported: false };

  const totals = (from: string, to: string) => db.rpc("sp_charge_totals", { p_account: account, p_from: from, p_to: to });
  const previews = async () => {
    const all: R[] = [];
    for (let at = 0; ; at += 1000) {
      const page = await db.from("sp_fee_preview").select("*").eq("sp_account_id", account).eq("marketplace_id", marketplace).order("sku").range(at, at + 999);
      if (page.error) return page;
      all.push(...((page.data ?? []) as R[]));
      if ((page.data ?? []).length < 1000) return { data: all, error: null };
    }
  };
  const [now, prev, preview, problem, shared] = await Promise.all([
    totals(r.from, r.to),
    totals(r.prevFrom, r.prevTo),
    previews(),
    db.from("sp_charge_sync").select("denied, error").eq("sp_account_id", account).maybeSingle(),
    db.from("brand_sp_links").select("brand_slug").eq("sp_account_id", account).eq("marketplace_id", marketplace).neq("brand_slug", brand),
  ]);
  if ([now, prev, preview, problem].some((x) => x.error && MISSING.has(x.error.code))) return { ...empty, linked: true, ready: false };
  for (const x of [now, prev, preview, problem, shared]) if (x.error) throw new Error(x.error.message);

  const rows = (data: unknown): ChargeRow[] =>
    forMarketplace(
      ((data as { rows: R[] }).rows ?? []).map((x) => ({
        currency: String(x.currency),
        marketplace: String(x.marketplace),
        kind: x.kind as ChargeKind,
        type: String(x.type),
        onRefund: !!x.on_refund,
        sku: String(x.sku),
        amount: Number(x.amount),
        units: Number(x.units),
      })),
      marketplace,
    );
  return {
    ready: true,
    linked: true,
    supported: true,
    currency: MARKETPLACES[marketplace].currency,
    sharedWith: (shared.data ?? []).map((x) => x.brand_slug as string),
    problem: problem.data ? { denied: !!problem.data.denied, error: String(problem.data.error) } : null,
    now: rows(now.data),
    prev: rows(prev.data),
    daysRead: Number((now.data as { days: number }).days),
    prevDaysRead: Number((prev.data as { days: number }).days),
    preview: ((preview.data ?? []) as R[]).map((x) => ({
      sku: String(x.sku),
      asin: (x.asin as string) ?? "",
      name: (x.product_name as string) ?? "",
      currency: (x.currency as string) ?? "",
      price: orNull(x.price),
      referral: orNull(x.referral_fee),
      fulfillment: orNull(x.fulfillment_fee),
      total: orNull(x.total_fee),
    })),
  };
}

// ── Demo ────────────────────────────────────────────────────────────────

/** This sample brand's account hasn't been read yet, to see the page while it fills. */
const DEMO_WAITING = "bloomwell";

async function demoRows(brand: string, from: string, to: string): Promise<ChargeRow[]> {
  const rows: ChargeRow[] = [];
  const days = daysBetween(from, to) + 1;
  const add = (kind: ChargeKind, type: string, amount: number, sku = "", o: Partial<ChargeRow> = {}) =>
    rows.push({ currency: "USD", marketplace: sku ? "Amazon.com" : "", kind, type, onRefund: false, sku, amount: Math.round(amount * 100) / 100, units: 0, ...o });
  let adCost = 0;
  let volume = 0;
  (await demoSource.products(brand, from, to)).forEach((p, i) => {
    const sku = (p.sku ?? p.asin).split(" · ")[0];
    const units = Math.round(p.units * 2.4);
    const sales = p.sales * 2.4;
    const back = Math.round(units * (0.03 + i * 0.012));
    const price = units ? sales / units : 0;
    adCost += p.cost;
    volume += units;
    add("sales", "Principal", sales, sku, { units });
    add("sales", "Promotion discount", -sales * 0.02, sku);
    add("referral", "Commission", -sales * 0.15, sku);
    // The second product ships in a bigger size tier than Amazon's estimate.
    add("fulfillment", "FBAPerUnitFulfillmentFee", -units * (3.86 + i * 0.74 + (i === 1 ? 1.32 : 0)), sku);
    add("refunds", "Principal", -back * price, sku, { onRefund: true });
    add("referral", "Commission", back * price * 0.15, sku, { onRefund: true });
    add("referral", "RefundCommission", -back * price * 0.03, sku, { onRefund: true });
    if (i === 1) add("returns", "FBACustomerReturnPerUnitFee", -back * 2.1, sku);
    if (i === 0) add("reimbursements", "WAREHOUSE_DAMAGE", 2 * price, sku);
  });
  add("storage", "FBAStorageFee", -volume * 0.21);
  add("storage", "FBALongTermStorageFee", -volume * 0.05);
  add("inbound", "FBAInboundTransportationFee", -volume * 0.33);
  add("inbound", "FBAInboundConvenienceFee", -volume * 0.18);
  add("promotions", "Coupon fee", -days * 1.7);
  if (days >= 28) add("subscription", "Subscription", -39.99);
  add("ads", "Advertising", -adCost);
  return rows;
}

async function demoData(brand: string, r: RangeDates): Promise<ChargesData> {
  const base = { ready: true, linked: true, supported: true, currency: MARKETPLACES[US_MARKETPLACE].currency, sharedWith: [], problem: null };
  if (brand === DEMO_WAITING) return { ...base, now: [], prev: [], daysRead: 0, prevDaysRead: 0, preview: [] };
  const products = await demoSource.products(brand, r.from, r.to);
  const days = daysBetween(r.from, r.to) + 1;
  return {
    ...base,
    now: await demoRows(brand, r.from, r.to),
    prev: await demoRows(brand, r.prevFrom, r.prevTo),
    daysRead: days,
    prevDaysRead: days,
    preview: products.map((p, i) => {
      const price = p.units ? Math.round((p.sales / p.units) * 100) / 100 : 25;
      const referral = Math.round(price * 15) / 100;
      const fulfillment = Math.round((3.86 + i * 0.74) * 100) / 100;
      const [sku, name] = (p.sku ?? p.asin).split(" · ");
      return { sku, asin: p.asin, name: name ?? "", currency: "USD", price, referral, fulfillment, total: referral + fulfillment };
    }),
  };
}

export function chargesData(brand: string, r: RangeDates): Promise<ChargesData> {
  return isDemoMode() ? demoData(brand, r) : supabaseData(brand, r);
}

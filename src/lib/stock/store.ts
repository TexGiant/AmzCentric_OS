import "server-only";
import { demoSource } from "@/lib/data/demo";
import { addDays, todayUtc } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { lastFullWeek, locateFc, regionOfState, type FcOverride, type FcStockRow, type Region, type ReservedRow, type SearchWeek, type ShipmentRow, type SpeedCounts } from "@/lib/stock/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Seller Central data for one brand (service role: callers check access to the brand first).
 * Demo mode generates a realistic sample so the page can be tried without SP-API.
 */

export type ZipCheck = { id: string; asin: string; zip: string; checkedOn: string; deliveryDays: number | null; prime: boolean | null; note: string | null; author: string | null };
export type JobStatus = { type: string; status: string; dataStart: string | null; processedAt: string | null; error: string | null; createdAt: string };

export type StockData = {
  /** Brand linked to a Seller Central account (data may still be on its way). */
  linked: boolean;
  /** Tables exist (migration 0012 ran). */
  ready: boolean;
  stockDate: string | null;
  stock: FcStockRow[];
  reserved: ReservedRow[];
  shipments: ShipmentRow[];
  weeks: SearchWeek[];
  overrides: Map<string, FcOverride>;
  zipChecks: ZipCheck[];
  jobs: JobStatus[];
};

const DEMAND_DAYS = 28;
const WEEKS = 12;
const MISSING = new Set(["42P01", "PGRST205"]);

async function supabaseData(brand: string): Promise<StockData> {
  const db = createAdminClient();
  const empty: StockData = { linked: false, ready: true, stockDate: null, stock: [], reserved: [], shipments: [], weeks: [], overrides: new Map(), zipChecks: [], jobs: [] };
  const link = await db.from("brand_sp_links").select("brand_slug").eq("brand_slug", brand).maybeSingle();
  if (link.error && MISSING.has(link.error.code)) return { ...empty, ready: false };
  if (link.error) throw new Error(link.error.message);
  if (!link.data) return empty;

  const latest = await db.from("fba_fc_stock").select("stock_date").eq("brand_slug", brand).order("stock_date", { ascending: false }).limit(1).maybeSingle();
  const stockDate = (latest.data?.stock_date as string | undefined) ?? null;
  const since = addDays(todayUtc(), -DEMAND_DAYS);
  const weeksFrom = addDays(lastFullWeek(todayUtc()).start, -7 * (WEEKS - 1));
  const [stock, resLatest, ships, weeks, fcs, zips, jobs] = await Promise.all([
    stockDate ? db.from("fba_fc_stock").select("*").eq("brand_slug", brand).eq("stock_date", stockDate).limit(20000) : Promise.resolve({ data: [], error: null }),
    db.from("fba_reserved").select("snapshot_date").eq("brand_slug", brand).order("snapshot_date", { ascending: false }).limit(1).maybeSingle(),
    db.from("fba_shipments_state").select("*").eq("brand_slug", brand).gte("ship_date", since).limit(50000),
    db.from("search_catalog_weekly").select("*").eq("brand_slug", brand).gte("week_start", weeksFrom).limit(20000),
    db.from("fc_regions").select("*"),
    db.from("zip_checks").select("*").eq("brand_slug", brand).order("checked_on", { ascending: false }).limit(100),
    db.from("sp_report_jobs").select("report_type, status, data_start, processed_at, error, created_at").eq("brand_slug", brand).order("created_at", { ascending: false }).limit(40),
  ]);
  for (const r of [stock, ships, weeks, fcs, zips, jobs]) if (r.error) throw new Error(r.error.message);
  const snap = resLatest.data?.snapshot_date as string | undefined;
  const reserved = snap ? await db.from("fba_reserved").select("*").eq("brand_slug", brand).eq("snapshot_date", snap).limit(20000) : { data: [], error: null };
  if (reserved.error) throw new Error(reserved.error.message);

  type R = Record<string, unknown>;
  return {
    linked: !!link.data,
    ready: true,
    stockDate,
    stock: ((stock.data ?? []) as R[]).map((r) => ({
      date: r.stock_date as string,
      msku: r.msku as string,
      asin: (r.asin as string) ?? "",
      fnsku: (r.fnsku as string) ?? "",
      fc: r.fc as string,
      disposition: r.disposition as string,
      ending: Number(r.ending),
      inTransit: Number(r.in_transit),
      receipts: Number(r.receipts),
      shipments: Number(r.shipments),
    })),
    reserved: ((reserved.data ?? []) as R[]).map((r) => ({
      msku: r.msku as string,
      asin: (r.asin as string) ?? "",
      reserved: Number(r.reserved),
      customerOrders: Number(r.customer_orders),
      fcProcessing: Number(r.fc_processing),
      fcTransfers: Number(r.fc_transfers),
      staging: Number(r.staging),
    })),
    shipments: ((ships.data ?? []) as R[]).map((r) => ({ date: r.ship_date as string, msku: r.msku as string, state: r.ship_state as string, fc: r.fc as string, units: Number(r.units) })),
    weeks: ((weeks.data ?? []) as R[]).map((r) => ({
      weekStart: r.week_start as string,
      asin: r.asin as string,
      impressions: r.impressions as SpeedCounts,
      clicks: r.clicks as SpeedCounts,
      purchases: r.purchases as SpeedCounts,
      sales: Number(r.sales),
    })),
    overrides: new Map(((fcs.data ?? []) as R[]).map((r) => [r.fc as string, { fc: r.fc as string, state: (r.state as string) ?? null, region: (r.region as Region) ?? null }])),
    zipChecks: ((zips.data ?? []) as R[]).map((r) => ({
      id: r.id as string,
      asin: r.asin as string,
      zip: r.zip as string,
      checkedOn: r.checked_on as string,
      deliveryDays: r.delivery_days == null ? null : Number(r.delivery_days),
      prime: (r.prime as boolean | null) ?? null,
      note: (r.note as string) ?? null,
      author: (r.author_email as string) ?? null,
    })),
    jobs: ((jobs.data ?? []) as R[]).map((r) => ({
      type: r.report_type as string,
      status: r.status as string,
      dataStart: (r.data_start as string) ?? null,
      processedAt: (r.processed_at as string) ?? null,
      error: (r.error as string) ?? null,
      createdAt: r.created_at as string,
    })),
  };
}

// ── Demo ────────────────────────────────────────────────────────────────

const g = globalThis as unknown as { __amzStockZips?: Map<string, ZipCheck[]> };
export const demoZipChecks = () => (g.__amzStockZips ??= new Map());

function rand(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

const DEMO_FCS = ["ONT8", "SMF3", "PHX7", "DFW7", "MDW2", "IND9", "ATL6", "CLT2", "EWR4", "ABE8"];
const STATE_WEIGHTS: Array<[string, number]> = [
  ["CA", 12], ["TX", 9], ["FL", 7], ["NY", 7], ["PA", 4], ["IL", 4], ["OH", 4], ["GA", 3], ["NC", 3], ["MI", 3], ["NJ", 3], ["VA", 3], ["WA", 2], ["AZ", 2], ["MA", 2], ["TN", 2], ["CO", 2], ["MN", 2], ["MO", 2], ["OR", 1],
];

async function demoData(brand: string): Promise<StockData> {
  const today = todayUtc();
  const stockDate = addDays(today, -1);
  const products = (await demoSource.products(brand, addDays(today, -7), addDays(today, -1))).slice(0, 8);
  const stock: FcStockRow[] = [];
  const reserved: ReservedRow[] = [];
  const shipments: ShipmentRow[] = [];
  const weeks: SearchWeek[] = [];
  products.forEach((p, i) => {
    const msku = (p.sku ?? p.asin).split(" · ")[0];
    // Product 1 has no stock east of the Mississippi; product 2 is mostly stuck in transfer.
    const fcs = i === 0 ? ["ONT8", "SMF3", "PHX7", "DFW7"] : DEMO_FCS.filter((_, k) => rand(`${p.asin}${k}`) > 0.35);
    for (const fc of fcs) {
      const units = Math.round(40 + rand(`${p.asin}|${fc}`) * 260);
      stock.push({ date: stockDate, msku, asin: p.asin, fnsku: `X00${i}`, fc, disposition: "SELLABLE", ending: i === 1 ? Math.round(units / 6) : units, inTransit: i === 1 ? units : 0, receipts: 0, shipments: 0 });
    }
    reserved.push({ msku, asin: p.asin, reserved: 20 + i * 5, customerOrders: 12 + i, fcProcessing: i === 1 ? 140 : 5 + i, fcTransfers: 0, staging: 0 });
    for (let d = 1; d <= DEMAND_DAYS; d++) {
      const date = addDays(today, -d);
      for (const [st, w] of STATE_WEIGHTS) {
        const units = Math.floor(rand(`${p.asin}|${date}|${st}`) * w * (1.5 - i * 0.1));
        if (!units) continue;
        // Ship from a FC in the customer's region when there is one (as Amazon mostly does).
        const region = regionOfState(st);
        const near = fcs.filter((fc) => locateFc(fc).region === region);
        const local = near.length ? near[Math.floor(rand(`${date}${st}`) * near.length)] : fcs[Math.floor(rand(`${st}${p.asin}`) * fcs.length)];
        shipments.push({ date, msku, state: st, fc: local, units });
      }
    }
    let w = lastFullWeek(today).start;
    for (let k = 0; k < WEEKS; k++) {
      const total = Math.round(4000 + rand(`${p.asin}|${w}`) * 6000) - i * 300;
      // Product 1 lost fast delivery last week (its stock is all in the West).
      const share = i === 0 && k === 0 ? 0.34 : 0.72 + rand(`${w}|${p.asin}|s`) * 0.12;
      const fast = Math.round(total * share);
      const sameDay = Math.round(fast * 0.1);
      const oneDay = Math.round(fast * 0.45);
      const speed = (t: number, f: number): SpeedCounts => ({ total: t, sameDay: Math.round(f * 0.1), oneDay: Math.round(f * 0.45), twoDay: f - Math.round(f * 0.1) - Math.round(f * 0.45) });
      weeks.push({
        weekStart: w,
        asin: p.asin,
        impressions: { total, sameDay, oneDay, twoDay: fast - sameDay - oneDay },
        clicks: speed(Math.round(total * 0.012), Math.round(total * 0.012 * share)),
        purchases: speed(Math.round(total * 0.0015), Math.round(total * 0.0015 * share)),
        sales: Math.round(total * 0.0015 * 24 * 100) / 100,
      });
      w = addDays(w, -7);
    }
  });
  const zips = demoZipChecks().get(brand) ?? [];
  return {
    linked: true,
    ready: true,
    stockDate,
    stock,
    reserved,
    shipments,
    weeks,
    overrides: new Map(),
    zipChecks: zips,
    jobs: [
      { type: "GET_LEDGER_SUMMARY_VIEW_DATA", status: "done", dataStart: stockDate, processedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), error: null, createdAt: new Date(Date.now() - 4 * 3600_000).toISOString() },
      { type: "GET_BRAND_ANALYTICS_SEARCH_CATALOG_PERFORMANCE_REPORT", status: "done", dataStart: lastFullWeek(today).start, processedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), error: null, createdAt: new Date(Date.now() - 4 * 3600_000).toISOString() },
    ],
  };
}

export function stockData(brand: string): Promise<StockData> {
  return isDemoMode() ? demoData(brand) : supabaseData(brand);
}

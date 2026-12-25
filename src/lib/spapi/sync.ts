import "server-only";
import { parseFeePreview } from "@/lib/charges/rules";
import { addDays, todayUtc } from "@/lib/dates";
import { createReport, getReport, getReportDocument, MAX_RETRY_WAIT_MS, SpApiError, type SpAccount } from "@/lib/spapi/client";
import { parseSalesTraffic } from "@/lib/funnel/rules";
import { lastFullWeek, parseLedger, parseReserved, parseSearchCatalog, parseShipments } from "@/lib/stock/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Seller Central report pipeline for Regional stock & Prime health and the product funnel.
 *   requestSellerReports(): once a day, queues the reports each linked brand needs.
 *   pollSellerReports(): every 30 minutes, downloads finished reports and stores them.
 * Report types and options follow Amazon's SP-API report reference.
 */

export const REPORT = {
  ledger: "GET_LEDGER_SUMMARY_VIEW_DATA",
  reserved: "GET_RESERVED_INVENTORY_DATA",
  shipments: "GET_AMAZON_FULFILLED_SHIPMENTS_DATA_GENERAL",
  searchCatalog: "GET_BRAND_ANALYTICS_SEARCH_CATALOG_PERFORMANCE_REPORT",
  salesTraffic: "GET_SALES_AND_TRAFFIC_REPORT",
  feePreview: "GET_FBA_ESTIMATED_FBA_FEES_TXT_DATA",
} as const;

/**
 * Sales & Traffic history kept filled: the last TRAFFIC_DAYS days, one report per day (the ASIN rows
 * cover the whole requested window, so a day per report is what gives them a date). Amazon allows a
 * burst of 15 report requests, so each run asks for at most TRAFFIC_PER_RUN missing days, newest first,
 * and the history fills in over a few days.
 */
export const TRAFFIC_DAYS = 30;
export const TRAFFIC_PER_RUN = 4;

type Link = { brand_slug: string; marketplace_id: string; account: SpAccount };
type Job = { id: string; brand_slug: string; report_type: string; data_start: string | null; data_end: string | null; report_id: string | null; status: string };

const day = (ymd: string, end = false) => `${ymd}T${end ? "23:59:59" : "00:00:00"}Z`;

async function links(brands?: string[]): Promise<Link[]> {
  let q = createAdminClient().from("brand_sp_links").select("brand_slug, marketplace_id, account:sp_accounts(id, region, refresh_token)");
  if (brands?.length) q = q.in("brand_slug", brands);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    brand_slug: r.brand_slug as string,
    marketplace_id: r.marketplace_id as string,
    account: (Array.isArray(r.account) ? r.account[0] : r.account) as SpAccount,
  }));
}

/**
 * Search Catalog Performance and Sales & Traffic need the Brand Analytics role. Amazon can approve an
 * app without it; then every request fails and uses up the seller's report quota (a burst of 15), so
 * they're only requested once SPAPI_BRAND_ANALYTICS=true says the role has been granted.
 */
export const BRAND_ANALYTICS_REPORTS: readonly string[] = [REPORT.searchCatalog, REPORT.salesTraffic];
export const brandAnalyticsEnabled = () => process.env.SPAPI_BRAND_ANALYTICS === "true";

export type PlannedReport = { type: string; start: string | null; end: string | null; options?: Record<string, string>; times?: [string, string] };

/** The reports one linked brand needs for `today` (newest first where it matters). */
export function planReports(today: string, opts: { backfill?: boolean; brandAnalytics: boolean; feePreview?: boolean }): PlannedReport[] {
  const yesterday = addDays(today, -1);
  const want: PlannedReport[] = [];
  const ledgerDays = opts.backfill ? [3, 2, 1].map((n) => addDays(today, -n)) : [yesterday];
  for (const d of ledgerDays) want.push({ type: REPORT.ledger, start: d, end: d, options: { aggregateByLocation: "FC", aggregatedByTimePeriod: "DAILY" }, times: [day(d), day(d, true)] });
  want.push({ type: REPORT.reserved, start: today, end: today });
  // Max one month per shipments report, and Amazon allows 12 requests per 8 hours: one 28-day window a day.
  want.push({ type: REPORT.shipments, start: addDays(today, -28), end: yesterday, times: [day(addDays(today, -28)), day(yesterday, true)] });
  // Estimated fees per unit: Amazon refreshes them every 72 hours and wants a window that reaches back at least that far.
  if (opts.feePreview) want.push({ type: REPORT.feePreview, start: today, end: today, times: [new Date(Date.now() - 73 * 3_600_000).toISOString(), new Date().toISOString()] });
  if (!opts.brandAnalytics) return want;
  // Sales & Traffic by child ASIN: the ASIN rows cover the whole window, so ask for one day per report.
  for (const d of Array.from({ length: TRAFFIC_DAYS }, (_, i) => addDays(today, -(i + 1))))
    want.push({ type: REPORT.salesTraffic, start: d, end: d, options: { dateGranularity: "DAY", asinGranularity: "CHILD" }, times: [day(d), day(d, true)] });
  const weeks = opts.backfill ? 6 : 1;
  let w = lastFullWeek(today);
  for (let i = 0; i < weeks; i++) {
    want.push({ type: REPORT.searchCatalog, start: w.start, end: w.end, options: { reportPeriod: "WEEK" }, times: [w.start, w.end] });
    w = { start: addDays(w.start, -7), end: addDays(w.end, -7) };
  }
  return want;
}

const FEE_PREVIEW_EVERY_DAYS = 3;
/** Off until migration 0017 has run: there would be nowhere to store the report. */
async function feePreviewReady(): Promise<boolean> {
  const { error } = await createAdminClient().from("sp_fee_preview").select("sku").limit(1);
  if (error) console.warn("fee preview not requested (has migration 0017 been run?)", error.message);
  return !error;
}

/** `postponed`: reports not asked for because Amazon's request limit or the deadline was reached. */
export type RequestResult = { requested: number; skipped: number; postponed: number; errors: string[] };

/**
 * Queue today's reports for every linked brand (or the given ones). Skips anything already
 * requested or stored for the same window. `backfill` also asks for the last few days / weeks.
 * Once Amazon throttles a seller account, or `deadline` (ms since epoch) passes, the rest is
 * postponed: nothing is stored for those reports, so the next run asks for them again.
 */
export async function requestSellerReports(opts: { brands?: string[]; backfill?: boolean; today?: string; deadline?: number } = {}): Promise<RequestResult> {
  const db = createAdminClient();
  const today = opts.today ?? todayUtc();
  const result: RequestResult = { requested: 0, skipped: 0, postponed: 0, errors: [] };
  const throttled = new Set<string>();
  const outOfTime = () => !!opts.deadline && Date.now() >= opts.deadline;

  const brandAnalytics = brandAnalyticsEnabled();
  const feePreview = await feePreviewReady();
  const allLinks = await links();

  for (const l of allLinks.filter((x) => !opts.brands?.length || opts.brands.includes(x.brand_slug))) {
    const want = planReports(today, { backfill: opts.backfill, brandAnalytics, feePreview });
    // The fee preview covers the whole seller account (once a day at most), so brands on the same account share one.
    const sameStore = allLinks.filter((x) => x.account.id === l.account.id && x.marketplace_id === l.marketplace_id).map((x) => x.brand_slug);
    let trafficAsked = 0;
    for (const r of want) {
      if (r.type === REPORT.salesTraffic && trafficAsked >= TRAFFIC_PER_RUN) continue;
      if (outOfTime()) {
        result.postponed++;
        if (r.type === REPORT.salesTraffic) trafficAsked++;
        continue;
      }
      const jobs = db.from("sp_report_jobs").select("id").eq("report_type", r.type);
      const { data: existing } = await (r.type === REPORT.feePreview
        ? jobs.in("brand_slug", sameStore).gte("data_start", addDays(today, -(FEE_PREVIEW_EVERY_DAYS - 1)))
        : jobs.eq("brand_slug", l.brand_slug).eq("data_start", r.start)
      )
        .in("status", ["requested", "processing", "done", "empty"])
        .limit(1);
      if (existing?.length) {
        result.skipped++;
        continue;
      }
      if (r.type === REPORT.salesTraffic) trafficAsked++;
      if (throttled.has(l.account.id)) {
        result.postponed++;
        continue;
      }
      try {
        const spec = {
          reportType: r.type,
          marketplaceIds: [l.marketplace_id],
          ...(r.times ? { dataStartTime: r.times[0], dataEndTime: r.times[1] } : {}),
          ...(r.options ? { reportOptions: r.options } : {}),
        };
        const reportId = await createReport(l.account, spec, opts.deadline);
        await db.from("sp_report_jobs").insert({ brand_slug: l.brand_slug, report_type: r.type, data_start: r.start, data_end: r.end, report_id: reportId, status: "requested" });
        result.requested++;
      } catch (e) {
        const limited = e instanceof SpApiError && e.status === 429;
        if (limited || outOfTime()) {
          console.warn("seller report request postponed", l.brand_slug, r.type, e);
          if (limited) throttled.add(l.account.id);
          result.postponed++;
          continue;
        }
        const msg = e instanceof SpApiError ? `${e.message}: ${e.body.slice(0, 300)}` : e instanceof Error ? e.message : String(e);
        console.error("seller report request failed", l.brand_slug, r.type, e);
        result.errors.push(`${l.brand_slug} ${r.type}: ${msg}`);
        await db.from("sp_report_jobs").insert({ brand_slug: l.brand_slug, report_type: r.type, data_start: r.start, data_end: r.end, status: "failed", error: msg.slice(0, 500) });
      }
    }
  }
  return result;
}

export type PollResult = { checked: number; stored: number; failed: number; waiting: number; errors: string[] };

/** Download finished reports and store them. Stops before `deadline` (ms since epoch). */
export async function pollSellerReports(opts: { deadline?: number; brands?: string[] } = {}): Promise<PollResult> {
  const db = createAdminClient();
  let q = db.from("sp_report_jobs").select("*").in("status", ["requested", "processing"]).not("report_id", "is", null).order("created_at").limit(60);
  if (opts.brands?.length) q = q.in("brand_slug", opts.brands);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const jobs = (data ?? []) as Job[];
  const linkOf = new Map((await links([...new Set(jobs.map((j) => j.brand_slug))])).map((l) => [l.brand_slug, l]));
  const result: PollResult = { checked: 0, stored: 0, failed: 0, waiting: 0, errors: [] };

  for (const job of jobs) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const link = linkOf.get(job.brand_slug);
    if (!link) continue;
    const account = link.account;
    result.checked++;
    try {
      const rep = await getReport(account, job.report_id!, opts.deadline);
      if (rep.processingStatus === "IN_QUEUE" || rep.processingStatus === "IN_PROGRESS") {
        result.waiting++;
        if (job.status !== "processing") await db.from("sp_report_jobs").update({ status: "processing" }).eq("id", job.id);
        continue;
      }
      if (rep.processingStatus !== "DONE" || !rep.reportDocumentId) {
        // FATAL also means "no data for that period yet" for Brand Analytics; tomorrow's run asks again.
        await db.from("sp_report_jobs").update({ status: "failed", error: `Amazon: ${rep.processingStatus}`, processed_at: new Date().toISOString() }).eq("id", job.id);
        result.failed++;
        continue;
      }
      const text = await getReportDocument(account, rep.reportDocumentId, opts.deadline);
      const saved = await storeReport(job, text, link);
      await db
        .from("sp_report_jobs")
        .update({ status: saved ? "done" : "empty", document_id: rep.reportDocumentId, rows_saved: saved, error: null, processed_at: new Date().toISOString() })
        .eq("id", job.id);
      result.stored += saved;
    } catch (e) {
      const cutShort = !!opts.deadline && Date.now() + MAX_RETRY_WAIT_MS >= opts.deadline && e instanceof SpApiError && (e.status === 429 || e.status >= 500);
      if (cutShort || (e instanceof Error && e.name === "TimeoutError")) {
        // Our deadline ended the call or its retries, not a bad report: leave the job open for the next poll.
        console.warn("seller report poll ran out of time", job.id);
        result.waiting++;
        break;
      }
      const msg = e instanceof SpApiError ? `${e.message}: ${e.body.slice(0, 300)}` : e instanceof Error ? e.message : String(e);
      console.error("seller report poll failed", job.id, e);
      result.errors.push(`${job.brand_slug} ${job.report_type}: ${msg}`);
      await db.from("sp_report_jobs").update({ status: "failed", error: msg.slice(0, 500), processed_at: new Date().toISOString() }).eq("id", job.id);
      result.failed++;
    }
  }
  return result;
}

function check(res: { error: { message: string } | null }) {
  if (res.error) throw new Error(res.error.message);
}

async function insertChunks(table: string, rows: Record<string, unknown>[], onConflict?: string) {
  const db = createAdminClient();
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    check(onConflict ? await db.from(table).upsert(chunk, { onConflict }) : await db.from(table).insert(chunk));
  }
}

/** Parse a downloaded report and replace the stored rows for its window. Returns rows saved. */
async function storeReport(job: Job, text: string, link: Link): Promise<number> {
  const db = createAdminClient();
  const brand = job.brand_slug;
  switch (job.report_type) {
    case REPORT.ledger: {
      const rows = parseLedger(text);
      const dates = [...new Set(rows.map((r) => r.date))];
      for (const d of dates) check(await db.from("fba_fc_stock").delete().eq("brand_slug", brand).eq("stock_date", d));
      // Several lines can share a key (e.g. per Store); add them up.
      const agg = new Map<string, Record<string, unknown> & { ending: number; in_transit: number; receipts: number; shipments: number }>();
      for (const r of rows) {
        const k = `${r.date}|${r.msku}|${r.fc}|${r.disposition}`;
        const cur = agg.get(k) ?? { brand_slug: brand, stock_date: r.date, msku: r.msku, asin: r.asin || null, fnsku: r.fnsku || null, fc: r.fc, disposition: r.disposition || "UNKNOWN", ending: 0, in_transit: 0, receipts: 0, shipments: 0 };
        cur.ending += r.ending;
        cur.in_transit += r.inTransit;
        cur.receipts += r.receipts;
        cur.shipments += r.shipments;
        agg.set(k, cur);
      }
      await insertChunks("fba_fc_stock", [...agg.values()]);
      return agg.size;
    }
    case REPORT.reserved: {
      const rows = parseReserved(text);
      const snapshot = job.data_start ?? todayUtc();
      check(await db.from("fba_reserved").delete().eq("brand_slug", brand).eq("snapshot_date", snapshot));
      await insertChunks(
        "fba_reserved",
        rows.map((r) => ({ brand_slug: brand, snapshot_date: snapshot, msku: r.msku, asin: r.asin || null, reserved: r.reserved, customer_orders: r.customerOrders, fc_processing: r.fcProcessing, fc_transfers: r.fcTransfers, staging: r.staging })),
      );
      return rows.length;
    }
    case REPORT.shipments: {
      const { rows } = parseShipments(text);
      if (job.data_start && job.data_end) check(await db.from("fba_shipments_state").delete().eq("brand_slug", brand).gte("ship_date", job.data_start).lte("ship_date", job.data_end));
      await insertChunks(
        "fba_shipments_state",
        rows.map((r) => ({ brand_slug: brand, ship_date: r.date, msku: r.msku, ship_state: r.state, fc: r.fc, units: r.units })),
      );
      return rows.length;
    }
    case REPORT.searchCatalog: {
      const weeks = parseSearchCatalog(JSON.parse(text || "{}"));
      await insertChunks(
        "search_catalog_weekly",
        weeks.map((w) => ({ brand_slug: brand, week_start: w.weekStart, asin: w.asin, impressions: w.impressions, clicks: w.clicks, cart_adds: w.cartAdds ?? null, purchases: w.purchases, sales: w.sales })),
        "brand_slug,week_start,asin",
      );
      return weeks.length;
    }
    case REPORT.salesTraffic: {
      if (!job.data_start) return 0;
      const rows = parseSalesTraffic(JSON.parse(text || "{}"), job.data_start);
      check(await db.from("asin_traffic_daily").delete().eq("brand_slug", brand).eq("date", job.data_start));
      await insertChunks(
        "asin_traffic_daily",
        rows.map((r) => ({
          brand_slug: brand,
          date: r.date,
          asin: r.asin,
          parent_asin: r.parentAsin,
          sessions: r.sessions,
          page_views: r.pageViews,
          units_ordered: r.units,
          total_order_items: r.orderItems,
          ordered_sales: r.sales,
          buy_box_pct: r.buyBoxPct,
        })),
      );
      return rows.length;
    }
    case REPORT.feePreview: {
      const rows = parseFeePreview(text);
      if (!rows.length) return 0; // keep the last estimates rather than wiping them
      const snapshot = job.data_start ?? todayUtc();
      await insertChunks(
        "sp_fee_preview",
        rows.map((r) => ({
          sp_account_id: link.account.id,
          marketplace_id: link.marketplace_id,
          sku: r.sku,
          asin: r.asin || null,
          product_name: r.name || null,
          currency: r.currency || null,
          price: r.price,
          referral_fee: r.referral,
          fulfillment_fee: r.fulfillment,
          total_fee: r.total,
          snapshot_date: snapshot,
        })),
        "sp_account_id,marketplace_id,sku",
      );
      return rows.length;
    }
    default:
      return 0;
  }
}

import { addDays, eachDay } from "@/lib/dates";
import type { SpRegion } from "@/lib/spapi/client";
import { zonedToUtc } from "@/lib/team/rules";

/*
 * Total sales from Amazon's order metrics (Sales API, getOrderMetrics): which marketplaces to read for
 * which brand, the time windows Amazon expects, and reading its answer. Pure, so tests cover it.
 */

/** Amazon keeps two years; stay inside it. */
export const HISTORY_DAYS = 720;
/** Re-read every time: pending orders get a price, and cancelled ones drop out. */
export const REFRESH_DAYS = 35;
/** Hourly figures cover the Hourly page (today, and 7 days before any of the last 8 days). */
export const HOURLY_DAYS = 15;

export type SyncProblem = "shared" | "two_sellers" | "other_region" | "not_a_seller" | "denied" | "failed";

export type SalesLink = { brand: string; accountId: string; region: SpRegion; marketplace: string };
export type SalesProfile = { brand: string; marketplace: string | null; timezone: string; region: string; sellerId: string | null; type: string | null };
export type SalesTarget = { brand: string; accountId: string; marketplace: string; timezone: string; problem: SyncProblem | null };

/**
 * One entry per linked brand and marketplace it advertises in. Amazon's figure covers a whole seller
 * account, so it is a brand's total only when that account belongs to this brand alone.
 */
export function salesTargets(links: SalesLink[], profiles: SalesProfile[]): SalesTarget[] {
  const out: SalesTarget[] = [];
  const marketsOf = (l: SalesLink) => new Set([l.marketplace, ...profiles.filter((p) => p.brand === l.brand).map((p) => p.marketplace)]);
  for (const l of links) {
    const own = profiles.filter((p) => p.brand === l.brand && p.marketplace);
    for (const marketplace of new Set(own.map((p) => p.marketplace!))) {
      const here = own.filter((p) => p.marketplace === marketplace);
      const sellers = new Set(here.map((p) => p.sellerId).filter(Boolean));
      const problem: SyncProblem | null = here.some((p) => p.type === "vendor")
        ? "not_a_seller"
        : here.some((p) => p.region !== l.region)
          ? "other_region"
          : sellers.size > 1
            ? "two_sellers"
            : links.some((o) => o.brand !== l.brand && o.accountId === l.accountId && marketsOf(o).has(marketplace))
              ? "shared"
              : null;
      out.push({ brand: l.brand, accountId: l.accountId, marketplace, timezone: here[0].timezone, problem });
    }
  }
  return out;
}

/** Local time with its offset, e.g. 2026-11-01T00:00:00-07:00 (Amazon wants the marketplace's own offset). */
export function isoInTz(at: Date, tz: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const local = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
  const mins = Math.round((Date.parse(`${local}Z`) - at.getTime()) / 60_000);
  const abs = Math.abs(mins);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${local}${mins < 0 ? "-" : "+"}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

const midnight = (ymd: string, tz: string) => isoInTz(zonedToUtc(ymd, "00:00", tz), tz);

/** Full days from..to; Amazon's end is exclusive. */
export const dayInterval = (from: string, to: string, tz: string) => `${midnight(from, tz)}--${midnight(addDays(to, 1), tz)}`;

/** From midnight on `from` to the last full hour. Null just after midnight on the first day. */
export function hourInterval(from: string, now: Date, tz: string): { interval: string; end: Date } | null {
  const minute = Number(isoInTz(now, tz).slice(14, 16));
  const end = new Date(Math.floor(now.getTime() / 60_000) * 60_000 - minute * 60_000);
  const start = zonedToUtc(from, "00:00", tz);
  return end > start ? { interval: `${isoInTz(start, tz)}--${isoInTz(end, tz)}`, end } : null;
}

export type OrderMetric = { interval: string; unitCount?: number; orderCount?: number; totalSales?: { amount?: number | string } };
export type SalesPoint = { sales: number; units: number; orders: number };
export type DaySales = SalesPoint & { date: string };
export type HourSales = DaySales & { hour: number };

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) throw new Error("order metrics: a figure isn't a number");
  return n;
};

/** Amazon's rows by local date and hour. */
function points(rows: OrderMetric[], tz: string): Array<HourSales> {
  return rows.map((r) => {
    const at = new Date(r.interval.split("--")[0]);
    if (Number.isNaN(at.getTime())) throw new Error("order metrics: unreadable interval");
    const local = isoInTz(at, tz);
    return { date: local.slice(0, 10), hour: Number(local.slice(11, 13)), sales: num(r.totalSales?.amount), units: num(r.unitCount), orders: num(r.orderCount) };
  });
}

function addUp<T extends SalesPoint>(into: Map<string, T>, key: string, p: SalesPoint) {
  const cur = into.get(key);
  if (!cur) return;
  cur.sales = Math.round((cur.sales + p.sales) * 100) / 100;
  cur.units += p.units;
  cur.orders += p.orders;
}

/** One row per day from..to; a day Amazon leaves out had no orders. */
export function parseDays(rows: OrderMetric[], from: string, to: string, tz: string): DaySales[] {
  const out = new Map<string, DaySales>(eachDay(from, to).map((date) => [date, { date, sales: 0, units: 0, orders: 0 }]));
  for (const p of points(rows, tz)) addUp(out, p.date, p);
  return [...out.values()];
}

/** One row per hour that has finished. When clocks go back, the repeated hour's two figures are added. */
export function parseHours(rows: OrderMetric[], from: string, end: Date, tz: string): HourSales[] {
  const out = new Map<string, HourSales>();
  for (let t = zonedToUtc(from, "00:00", tz).getTime(); t < end.getTime(); t += 3_600_000) {
    const local = isoInTz(new Date(t), tz);
    const date = local.slice(0, 10);
    const hour = Number(local.slice(11, 13));
    out.set(`${date}:${hour}`, { date, hour, sales: 0, units: 0, orders: 0 });
  }
  for (const p of points(rows, tz)) addUp(out, `${p.date}:${p.hour}`, p);
  return [...out.values()];
}

/** A finished day's total from its hours, for a day whose ad report is late. Null until the day's last hour is in. */
export function dayFromHours(hours: HourSales[], date: string): number | null {
  const day = hours.filter((h) => h.date === date);
  return day.some((h) => h.hour === 23) ? day.reduce((a, h) => a + h.sales, 0) : null;
}

export type SyncState = { accountId: string | null; from: string | null; through: string | null; problem: string | null; triedAt: string };

/** First read: the full history. After that: the recent days, plus any gap since the last read. */
export function windowFor(state: SyncState | undefined, accountId: string, today: string): { from: string; to: string } {
  const to = addDays(today, -1);
  const recent = addDays(today, -REFRESH_DAYS);
  if (!state?.from || !state.through || state.accountId !== accountId) return { from: addDays(today, -HISTORY_DAYS), to };
  const next = addDays(state.through, 1);
  return { from: next < recent ? next : recent, to };
}

const RETRY_MS = 6 * 3_600_000;

/** A product is read once a day, and again a few hours after a failed try. */
export function productDue(state: SyncState | undefined, accountId: string, today: string, now: Date): boolean {
  if (!state || state.accountId !== accountId) return true;
  if (state.problem) return now.getTime() - Date.parse(state.triedAt) > RETRY_MS;
  return !state.through || state.through < addDays(today, -1);
}

export type SalesStatus = { ready: boolean; note: string | null };

const WHY: Record<SyncProblem, (where: string) => string> = {
  shared: () => "This seller account is shared with another brand, and Amazon doesn't split its total by brand. Totals per product still work.",
  two_sellers: (w) => `This brand's ad profiles${w} belong to two different seller accounts, and only one can be linked.`,
  other_region: (w) => `The linked seller account doesn't cover this brand's ad profile${w}.`,
  not_a_seller: (w) => `Amazon gives order totals for sellers only, and this brand's ad profile${w} is a vendor account.`,
  denied: (w) => `Amazon refused access to order totals${w}. Reconnect the account in Settings → Seller Central.`,
  failed: (w) => `The last read of total sales${w} from Amazon failed. It is tried again every 30 minutes.`,
};

/** Why a brand has no total sales, or that it does. */
export function salesStatus(
  linked: boolean,
  markets: Array<{ marketplace: string | null; country: string | null }>,
  syncs: Array<{ marketplace: string; from: string | null; through: string | null; problem: string | null }>,
): SalesStatus {
  if (!linked) return { ready: false, note: "Total and organic sales need this brand's Seller Central account. An admin can connect it in Settings → Seller Central." };
  if (!markets.length) return { ready: false, note: "This brand has no enabled ad profile yet." };
  let ready = true;
  let note: string | null = null;
  for (const m of markets) {
    const s = syncs.find((x) => x.marketplace === m.marketplace);
    const covered = !!s?.through;
    const where = m.country && markets.length > 1 ? ` in ${m.country}` : "";
    if (!covered) ready = false;
    if (s?.problem) note ??= (WHY[s.problem as SyncProblem] ?? WHY.failed)(where);
    else if (!covered) note ??= `Total sales${where} haven't arrived from Amazon yet. The first read runs within 30 minutes of connecting.`;
  }
  return { ready, note };
}


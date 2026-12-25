/*
 * Product-level Amazon funnel: for each ASIN, the shopper journey from impression to purchase,
 * split into ads (Sponsored Products) and organic, with the step where it leaks most.
 * Pure (no server imports) so the sync, the page and the tests share it.
 *
 * Sources and what each stage means:
 *   Search impressions / clicks / cart adds / purchases — Brand Analytics Search Catalog Performance
 *     (weekly, Sunday–Saturday, search results only, ads and organic together).
 *   Sessions / page views / units / sales — SP-API Sales & Traffic by child ASIN (daily, all traffic).
 *   Ads — Sponsored Products advertised-product report (daily; 7-day attribution).
 * Organic = total − ads. It's an estimate: SP impressions also include product-page placements that
 * the search report doesn't count, and SB / SD sales aren't split by ASIN yet, so they sit in organic.
 */

import { addDays } from "@/lib/dates";
import type { SearchWeek } from "@/lib/stock/rules";

// ── Sales & Traffic report ──────────────────────────────────────────────

export type TrafficRow = {
  date: string;
  asin: string;
  parentAsin: string | null;
  sessions: number;
  pageViews: number;
  units: number;
  orderItems: number;
  sales: number;
  /** Featured Offer (Buy Box) %, 0–100; null when Amazon gives none. */
  buyBoxPct: number | null;
};

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);

/** GET_SALES_AND_TRAFFIC_REPORT JSON (asinGranularity CHILD) for one day → one row per child ASIN. */
export function parseSalesTraffic(json: unknown, date: string): TrafficRow[] {
  const rows = (json as { salesAndTrafficByAsin?: unknown[] })?.salesAndTrafficByAsin;
  if (!Array.isArray(rows)) return [];
  const byAsin = new Map<string, TrafficRow & { bbWeight: number; bbSum: number }>();
  for (const raw of rows) {
    const r = raw as Record<string, unknown>;
    const asin = String(r.childAsin ?? r.asin ?? "").trim();
    if (!asin) continue;
    const s = (r.salesByAsin ?? {}) as Record<string, unknown>;
    const t = (r.trafficByAsin ?? {}) as Record<string, unknown>;
    const sales = (s.orderedProductSales ?? {}) as { amount?: unknown };
    const sessions = n(t.sessions) || n(t.browserSessions) + n(t.mobileAppSessions);
    const pageViews = n(t.pageViews) || n(t.browserPageViews) + n(t.mobileAppPageViews);
    const bb = t.buyBoxPercentage;
    const cur = byAsin.get(asin) ?? { date, asin, parentAsin: r.parentAsin ? String(r.parentAsin) : null, sessions: 0, pageViews: 0, units: 0, orderItems: 0, sales: 0, buyBoxPct: null, bbWeight: 0, bbSum: 0 };
    cur.sessions += sessions;
    cur.pageViews += pageViews;
    cur.units += n(s.unitsOrdered);
    cur.orderItems += n(s.totalOrderItems);
    cur.sales += n(sales.amount);
    if (bb != null && Number.isFinite(Number(bb))) {
      // Weight by page views so a SKU with almost no traffic doesn't swing the ASIN's Buy Box %.
      const w = Math.max(pageViews, 1);
      cur.bbWeight += w;
      cur.bbSum += Number(bb) * w;
    }
    byAsin.set(asin, cur);
  }
  return [...byAsin.values()].map(({ bbWeight, bbSum, ...row }) => ({ ...row, sales: Math.round(row.sales * 100) / 100, buyBoxPct: bbWeight ? Math.round((bbSum / bbWeight) * 100) / 100 : null }));
}

// ── Windows ─────────────────────────────────────────────────────────────

/** Search Catalog weeks (Sunday starts) that lie fully inside [from, to]. */
export function weeksInside(weekStarts: string[], from: string, to: string): string[] {
  return [...new Set(weekStarts)].filter((w) => w >= from && addDays(w, 6) <= to).sort();
}

// ── Funnel ──────────────────────────────────────────────────────────────

/** Sponsored Products numbers for one ASIN (or a brand). */
export type AdCounts = { impressions: number; clicks: number; units: number; orders: number; sales: number; cost: number };
export type TrafficTotals = { sessions: number; pageViews: number; units: number; sales: number; buyBoxPct: number | null };
export type SearchTotals = { impressions: number; clicks: number; cartAdds: number | null; purchases: number; sales: number };

export type FunnelInput = {
  asin: string;
  /** SP over the selected range. */
  ads: AdCounts;
  /** SP over the search weeks only (to subtract from the search report); null when no full week. */
  adsInWeeks: AdCounts | null;
  traffic: TrafficTotals | null;
  search: SearchTotals | null;
};

export type StageKey = "impressions" | "clicks" | "sessions" | "cartAdds" | "units" | "sales";
export type Stage = { key: StageKey; label: string; ads: number | null; organic: number | null; total: number | null; source: string };

export type StepKey = "searchCtr" | "clickToCart" | "cartToPurchase" | "unitSession" | "adCtr" | "adCvr";
export type Step = { key: StepKey; label: string; rate: number | null; volume: number };

export const STEP_LABELS: Record<StepKey, string> = {
  searchCtr: "Search impression → click",
  clickToCart: "Search click → cart add",
  cartToPurchase: "Cart add → purchase",
  unitSession: "Session → unit (unit session %)",
  adCtr: "Ad impression → click",
  adCvr: "Ad click → unit",
};

/** Least volume (the step's denominator) before a step can be called a leak. */
export const MIN_VOLUME: Record<StepKey, number> = { searchCtr: 500, clickToCart: 30, cartToPurchase: 10, unitSession: 50, adCtr: 500, adCvr: 30 };
/** A step leaks when its rate is this far below the brand's rate for the same step. */
export const LEAK_RATIO = 0.75;

export type Funnel = {
  asin: string;
  stages: Stage[];
  steps: Step[];
  /** Organic share of units (null without Sales & Traffic). */
  organicUnitShare: number | null;
  /** Organic share of search impressions (null without Brand Analytics). */
  organicImpressionShare: number | null;
  buyBoxPct: number | null;
};

const div = (a: number | null, b: number | null) => (a == null || b == null || b <= 0 ? null : a / b);
const minus = (a: number | null | undefined, b: number | null | undefined) => (a == null ? null : Math.max(0, a - (b ?? 0)));

export function buildFunnel(i: FunnelInput): Funnel {
  const t = i.traffic;
  const s = i.search;
  const w = i.adsInWeeks;
  const stages: Stage[] = [
    {
      key: "impressions",
      label: "Search impressions",
      ads: s ? (w?.impressions ?? 0) : i.ads.impressions,
      organic: s ? minus(s.impressions, w?.impressions) : null,
      total: s ? s.impressions : null,
      source: s ? "Brand Analytics (search) · ads: SP" : "SP ads only",
    },
    {
      key: "clicks",
      label: "Search clicks",
      ads: s ? (w?.clicks ?? 0) : i.ads.clicks,
      organic: s ? minus(s.clicks, w?.clicks) : null,
      total: s ? s.clicks : null,
      source: s ? "Brand Analytics (search) · ads: SP" : "SP ads only",
    },
    {
      key: "sessions",
      label: "Sessions",
      // An ad click lands on the product page, so ad clicks stand in for ad sessions.
      ads: t ? i.ads.clicks : null,
      organic: t ? minus(t.sessions, i.ads.clicks) : null,
      total: t ? t.sessions : null,
      source: "Sales & Traffic · ads: SP clicks",
    },
    {
      key: "cartAdds",
      label: "Cart adds",
      ads: null,
      organic: null,
      total: s?.cartAdds ?? null,
      source: "Brand Analytics (search); Amazon doesn't split cart adds for SP",
    },
    {
      key: "units",
      label: "Units ordered",
      ads: i.ads.units,
      organic: t ? minus(t.units, i.ads.units) : null,
      total: t ? t.units : null,
      source: "Sales & Traffic · ads: SP (7-day)",
    },
    {
      key: "sales",
      label: "Sales",
      ads: i.ads.sales,
      organic: t ? minus(t.sales, i.ads.sales) : null,
      total: t ? t.sales : null,
      source: "Sales & Traffic · ads: SP (7-day)",
    },
  ];

  const steps: Step[] = [
    { key: "searchCtr", label: STEP_LABELS.searchCtr, rate: s ? div(s.clicks, s.impressions) : null, volume: s?.impressions ?? 0 },
    { key: "clickToCart", label: STEP_LABELS.clickToCart, rate: s && s.cartAdds != null ? div(s.cartAdds, s.clicks) : null, volume: s?.clicks ?? 0 },
    { key: "cartToPurchase", label: STEP_LABELS.cartToPurchase, rate: s && s.cartAdds != null ? div(s.purchases, s.cartAdds) : null, volume: s?.cartAdds ?? 0 },
    { key: "unitSession", label: STEP_LABELS.unitSession, rate: t ? div(t.units, t.sessions) : null, volume: t?.sessions ?? 0 },
    { key: "adCtr", label: STEP_LABELS.adCtr, rate: div(i.ads.clicks, i.ads.impressions), volume: i.ads.impressions },
    { key: "adCvr", label: STEP_LABELS.adCvr, rate: div(i.ads.units, i.ads.clicks), volume: i.ads.clicks },
  ];

  const units = stages.find((x) => x.key === "units")!;
  const imps = stages.find((x) => x.key === "impressions")!;
  return {
    asin: i.asin,
    stages,
    steps,
    organicUnitShare: div(units.organic, units.total),
    organicImpressionShare: div(imps.organic, imps.total),
    buyBoxPct: t?.buyBoxPct ?? null,
  };
}

export type Leak = { step: StepKey; label: string; rate: number; brandRate: number; ratio: number };

/**
 * The step where this product loses the most shoppers compared with the brand as a whole:
 * the lowest rate ÷ brand rate, among steps with enough volume. Null when nothing is clearly weak.
 */
export function biggestLeak(f: Funnel, brand: Funnel): Leak | null {
  let worst: Leak | null = null;
  for (const st of f.steps) {
    const b = brand.steps.find((x) => x.key === st.key);
    if (st.rate == null || !b?.rate || st.volume < MIN_VOLUME[st.key]) continue;
    const ratio = st.rate / b.rate;
    if (ratio >= LEAK_RATIO) continue;
    if (!worst || ratio < worst.ratio) worst = { step: st.key, label: st.label, rate: st.rate, brandRate: b.rate, ratio };
  }
  return worst;
}

/** What a weak step means in plain words, and where to look first. */
export const STEP_PROBLEM: Record<StepKey, { title: string; hint: string }> = {
  searchCtr: { title: "Few clicks from search", hint: "Shoppers see it in search but don't click. Check the main image, title, price, rating and review count against the products around it." },
  clickToCart: { title: "Few add to cart", hint: "Shoppers open the page but don't add to cart. Check price, images, A+ content, reviews, the delivery date shown and whether we hold the Buy Box." },
  cartToPurchase: { title: "Carts abandoned", hint: "Shoppers add it to the cart but don't buy. Check for a price jump at checkout, slow delivery, an expired coupon, low stock or a competitor deal." },
  unitSession: { title: "Visits don't buy", hint: "Page visits don't turn into orders. Check the listing, price, reviews and Buy Box." },
  adCtr: { title: "Ads rarely clicked", hint: "Ads are shown but rarely clicked. Check targeting relevance, the main image and placements." },
  adCvr: { title: "Ad clicks don't buy", hint: "Ad clicks don't turn into orders. Check for search terms that don't match the product, add negatives, and check the listing." },
};

/** Whether any step has enough volume to be judged at all. */
export function hasEnoughVolume(f: Funnel): boolean {
  return f.steps.some((s) => s.rate != null && s.volume >= MIN_VOLUME[s.key]);
}

/**
 * Extra units and sales if the leaking step ran at the brand's rate and every other step stayed the same.
 * Sales is null when there are no sales to take an average price from.
 */
export function leakUpside(i: FunnelInput, leak: Leak): { units: number; sales: number | null } | null {
  const { ads, search: s, traffic: t } = i;
  const b = leak.brandRate;
  const adPrice = div(ads.sales, ads.units);
  const searchPrice = s ? div(s.sales, s.purchases) : null;
  let units: number | null = null;
  let price: number | null = null;
  if (leak.step === "adCtr") [units, price] = [(ads.impressions * b - ads.clicks) * (div(ads.units, ads.clicks) ?? 0), adPrice];
  else if (leak.step === "adCvr") [units, price] = [ads.clicks * b - ads.units, adPrice];
  else if (leak.step === "unitSession" && t) [units, price] = [t.sessions * b - t.units, div(t.sales, t.units)];
  else if (leak.step === "searchCtr" && s) [units, price] = [(s.impressions * b - s.clicks) * (div(s.purchases, s.clicks) ?? 0), searchPrice];
  else if (leak.step === "clickToCart" && s?.cartAdds != null) [units, price] = [(s.clicks * b - s.cartAdds) * (div(s.purchases, s.cartAdds) ?? 0), searchPrice];
  else if (leak.step === "cartToPurchase" && s?.cartAdds != null) [units, price] = [s.cartAdds * b - s.purchases, searchPrice];
  if (units == null || units <= 0) return null;
  return { units, sales: price == null ? null : units * price };
}

// ── The funnel diagram ──────────────────────────────────────────────────

export type JourneyStage = {
  key: "impressions" | "clicks" | "cartAdds" | "orders";
  label: string;
  /** Null = Amazon hasn't given us this stage (never shown as zero). */
  value: number | null;
  /** Ads / organic split; null when Amazon doesn't split this stage. */
  ads: number | null;
  organic: number | null;
  /** Rate from the last known stage before this one. */
  rate: number | null;
  /** The step that rate belongs to, to compare with the brand (null when a stage in between is missing). */
  step: StepKey | null;
};
export type Journey = { mode: "search" | "ads"; stages: JourneyStage[] };

/**
 * Impression → click → cart add → order, from ONE source so the stages can be compared:
 * all search traffic when Brand Analytics covers the product, otherwise Sponsored Products alone
 * (where Amazon gives no cart adds).
 */
export function buildJourney(i: FunnelInput): Journey {
  const s = i.search;
  if (!s) {
    const a = i.ads;
    const only = (v: number) => ({ value: v, ads: v, organic: null });
    return {
      mode: "ads",
      stages: [
        { key: "impressions", label: "Ad impressions", ...only(a.impressions), rate: null, step: null },
        { key: "clicks", label: "Ad clicks", ...only(a.clicks), rate: div(a.clicks, a.impressions), step: "adCtr" },
        { key: "cartAdds", label: "Cart adds", value: null, ads: null, organic: null, rate: null, step: null },
        { key: "orders", label: "Units sold", ...only(a.units), rate: div(a.units, a.clicks), step: "adCvr" },
      ],
    };
  }
  const w = i.adsInWeeks ?? ZERO_ADS;
  // Ad orders include 7-day attribution and product-page ads, so they can exceed the search report's total.
  // Then there's no meaningful split, and "0 organic" would be wrong.
  const split = (total: number, ads: number) => (ads > total ? { value: total, ads: null, organic: null } : { value: total, ads, organic: total - ads });
  const cart = s.cartAdds;
  return {
    mode: "search",
    stages: [
      { key: "impressions", label: "Search impressions", ...split(s.impressions, w.impressions), rate: null, step: null },
      { key: "clicks", label: "Search clicks", ...split(s.clicks, w.clicks), rate: div(s.clicks, s.impressions), step: "searchCtr" },
      { key: "cartAdds", label: "Cart adds", value: cart, ads: null, organic: null, rate: div(cart, s.clicks), step: cart == null ? null : "clickToCart" },
      { key: "orders", label: "Purchases", ...split(s.purchases, w.orders), rate: div(s.purchases, cart ?? s.clicks), step: cart == null ? null : "cartToPurchase" },
    ],
  };
}

/**
 * Bar heights (0–1) on a log scale: on a straight scale 0.4% of impressions would be invisible.
 * A missing stage gets the midpoint of its neighbours so the shape stays whole (it's drawn as an outline).
 */
export function journeyHeights(j: Journey): number[] {
  const max = Math.max(1, ...j.stages.map((s) => s.value ?? 0));
  const h = j.stages.map((s) => (s.value == null ? null : Math.log10(s.value + 1) / Math.log10(max + 1)));
  // Rounded so the server and the browser draw the same path (their Math.log10 can differ in the last digit).
  return h.map((v, k) => Math.round((v ?? ((h[k - 1] ?? 0) + (h[k + 1] ?? 0)) / 2) * 1000) / 1000);
}

// ── Aggregation helpers ─────────────────────────────────────────────────

export const ZERO_ADS: AdCounts = { impressions: 0, clicks: 0, units: 0, orders: 0, sales: 0, cost: 0 };

export function addAds(a: AdCounts, b: Partial<AdCounts>): AdCounts {
  return {
    impressions: a.impressions + (b.impressions ?? 0),
    clicks: a.clicks + (b.clicks ?? 0),
    units: a.units + (b.units ?? 0),
    orders: a.orders + (b.orders ?? 0),
    sales: a.sales + (b.sales ?? 0),
    cost: a.cost + (b.cost ?? 0),
  };
}

/** Sales & Traffic rows → totals per ASIN (Buy Box % weighted by page views). */
export function trafficByAsin(rows: TrafficRow[]): Map<string, TrafficTotals> {
  const acc = new Map<string, TrafficTotals & { bbW: number; bbS: number }>();
  for (const r of rows) {
    const c = acc.get(r.asin) ?? { sessions: 0, pageViews: 0, units: 0, sales: 0, buyBoxPct: null, bbW: 0, bbS: 0 };
    c.sessions += r.sessions;
    c.pageViews += r.pageViews;
    c.units += r.units;
    c.sales += r.sales;
    if (r.buyBoxPct != null) {
      const wgt = Math.max(r.pageViews, 1);
      c.bbW += wgt;
      c.bbS += r.buyBoxPct * wgt;
    }
    acc.set(r.asin, c);
  }
  return new Map([...acc].map(([k, { bbW, bbS, ...v }]) => [k, { ...v, buyBoxPct: bbW ? bbS / bbW : null }]));
}

/** Search Catalog weeks → totals per ASIN. Cart adds are null if any week predates migration 0015. */
export function searchByAsin(weeks: SearchWeek[]): Map<string, SearchTotals> {
  const acc = new Map<string, SearchTotals>();
  for (const w of weeks) {
    const c = acc.get(w.asin) ?? { impressions: 0, clicks: 0, cartAdds: 0, purchases: 0, sales: 0 };
    c.impressions += w.impressions.total;
    c.clicks += w.clicks.total;
    c.cartAdds = w.cartAdds == null || c.cartAdds == null ? null : c.cartAdds + w.cartAdds.total;
    c.purchases += w.purchases.total;
    c.sales += w.sales;
    acc.set(w.asin, c);
  }
  return acc;
}

/** Sum several inputs into one (the brand's funnel). */
export function combineInputs(asin: string, inputs: FunnelInput[]): FunnelInput {
  const anyTraffic = inputs.some((x) => x.traffic);
  const anySearch = inputs.some((x) => x.search);
  const anyWeeks = inputs.some((x) => x.adsInWeeks);
  let ads = ZERO_ADS;
  let adsInWeeks = ZERO_ADS;
  const traffic: TrafficTotals & { bbW: number; bbS: number } = { sessions: 0, pageViews: 0, units: 0, sales: 0, buyBoxPct: null, bbW: 0, bbS: 0 };
  const search: SearchTotals = { impressions: 0, clicks: 0, cartAdds: 0, purchases: 0, sales: 0 };
  for (const x of inputs) {
    ads = addAds(ads, x.ads);
    if (x.adsInWeeks) adsInWeeks = addAds(adsInWeeks, x.adsInWeeks);
    if (x.traffic) {
      traffic.sessions += x.traffic.sessions;
      traffic.pageViews += x.traffic.pageViews;
      traffic.units += x.traffic.units;
      traffic.sales += x.traffic.sales;
      if (x.traffic.buyBoxPct != null) {
        const wgt = Math.max(x.traffic.pageViews, 1);
        traffic.bbW += wgt;
        traffic.bbS += x.traffic.buyBoxPct * wgt;
      }
    }
    if (x.search) {
      search.impressions += x.search.impressions;
      search.clicks += x.search.clicks;
      search.cartAdds = x.search.cartAdds == null || search.cartAdds == null ? null : search.cartAdds + x.search.cartAdds;
      search.purchases += x.search.purchases;
      search.sales += x.search.sales;
    }
  }
  const { bbW, bbS, ...t } = traffic;
  return {
    asin,
    ads,
    adsInWeeks: anyWeeks ? adsInWeeks : null,
    traffic: anyTraffic ? { ...t, buyBoxPct: bbW ? bbS / bbW : null } : null,
    search: anySearch ? search : null,
  };
}

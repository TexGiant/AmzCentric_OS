/*
 * Regional stock & Prime health: where FBA stock sits, where orders ship to, and how much of
 * an ASIN's search traffic comes with fast (same-day / 1-day / 2-day) delivery.
 * Pure (no server imports) so the sync, the pages and the tests share it.
 *
 * Sources (Selling Partner API reports):
 *   GET_LEDGER_SUMMARY_VIEW_DATA (aggregateByLocation=FC, aggregatedByTimePeriod=DAILY): stock per FC
 *   GET_RESERVED_INVENTORY_DATA: reserved units per SKU
 *   GET_AMAZON_FULFILLED_SHIPMENTS_DATA_GENERAL: units shipped, ship-to state and shipping FC
 *   GET_BRAND_ANALYTICS_SEARCH_CATALOG_PERFORMANCE_REPORT (WEEK): search funnel by shipping speed
 */

// ── US regions ──────────────────────────────────────────────────────────

export const REGIONS = ["Pacific", "Mountain", "Central", "Midwest", "Southeast", "Northeast"] as const;
export type Region = (typeof REGIONS)[number];

const REGION_STATES: Record<Region, string[]> = {
  Pacific: ["WA", "OR", "CA", "NV", "AK", "HI"],
  Mountain: ["ID", "MT", "WY", "UT", "CO", "AZ", "NM"],
  Central: ["ND", "SD", "NE", "KS", "OK", "TX", "MN", "IA", "MO", "AR", "LA"],
  Midwest: ["WI", "IL", "MI", "IN", "OH", "KY"],
  Southeast: ["TN", "MS", "AL", "GA", "FL", "SC", "NC"],
  Northeast: ["VA", "WV", "MD", "DE", "DC", "PA", "NJ", "NY", "CT", "RI", "MA", "VT", "NH", "ME"],
};
const STATE_REGION = new Map<string, Region>(REGIONS.flatMap((r) => REGION_STATES[r].map((s) => [s, r] as [string, Region])));

const STATE_NAMES: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE",
  "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA",
  KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN",
  MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ",
  "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR",
  PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT",
  VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY",
};

/** "CA", "ca", "California" → "CA"; null when it isn't a US state. */
export function normalizeState(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toUpperCase().replace(/\./g, "");
  if (!s) return null;
  if (STATE_REGION.has(s)) return s;
  return STATE_NAMES[s] ?? null;
}

export const regionOfState = (state: string | null): Region | null => (state ? (STATE_REGION.get(state) ?? null) : null);

// ── Fulfillment centers ─────────────────────────────────────────────────

/**
 * Amazon names US fulfillment centers after the nearest airport (ONT8 = near Ontario, CA).
 * This maps the airport code to its state, so a FC's region is approximate; admins can
 * override any FC in Settings → Connections (fc_regions table).
 */
const AIRPORT_STATE: Record<string, string> = {
  // Pacific
  ONT: "CA", LGB: "CA", LAX: "CA", SAN: "CA", SMF: "CA", SCK: "CA", OAK: "CA", SJC: "CA", SFO: "CA", FAT: "CA", BUR: "CA", SNA: "CA", PSP: "CA", MCE: "CA", MER: "CA", POC: "CA", VGT: "NV", LAS: "NV", RNO: "NV", SEA: "WA", BFI: "WA", PAE: "WA", GEG: "WA", PDX: "OR", PSC: "WA", ANC: "AK", HNL: "HI",
  // Mountain
  PHX: "AZ", TUS: "AZ", AZA: "AZ", GYR: "AZ", SLC: "UT", OGD: "UT", DEN: "CO", COS: "CO", ABQ: "NM", BOI: "ID", BIL: "MT", CYS: "WY",
  // Central
  DFW: "TX", FTW: "TX", DAL: "TX", AFW: "TX", AUS: "TX", SAT: "TX", HOU: "TX", IAH: "TX", ELP: "TX", OKC: "OK", TUL: "OK", ICT: "KS", MCI: "MO", MKC: "MO", STL: "MO", OMA: "NE", MSP: "MN", DSM: "IA", CID: "IA", LIT: "AR", XNA: "AR", MSY: "LA", SHV: "LA", FAR: "ND", FSD: "SD",
  // Midwest
  ORD: "IL", MDW: "IL", RFD: "IL", PIA: "IL", MKE: "WI", IND: "IN", SDF: "KY", CVG: "KY", LEX: "KY", CMH: "OH", CLE: "OH", DAY: "OH", LCK: "OH", DTW: "MI", DET: "MI", GRR: "MI", FWA: "IN",
  // Southeast
  MEM: "TN", BNA: "TN", CHA: "TN", TYS: "TN", JAN: "MS", BHM: "AL", HSV: "AL", MOB: "AL", ATL: "GA", MGE: "GA", SAV: "GA", CLT: "NC", RDU: "NC", GSO: "NC", CAE: "SC", GSP: "SC", CHS: "SC", JAX: "FL", MCO: "FL", TPA: "FL", MIA: "FL", FLL: "FL", PBI: "FL", RSW: "FL", LAL: "FL",
  // Northeast
  RIC: "VA", ORF: "VA", IAD: "VA", DCA: "VA", ROA: "VA", BWI: "MD", PHL: "PA", PIT: "PA", ABE: "PA", AVP: "PA", MDT: "PA", ILG: "DE", EWR: "NJ", TEB: "NJ", ACY: "NJ", JFK: "NY", LGA: "NY", ALB: "NY", BUF: "NY", SYR: "NY", ROC: "NY", SWF: "NY", ISP: "NY", BOS: "MA", BDL: "CT", HVN: "CT", PVD: "RI", MHT: "NH", PWM: "ME", BTV: "VT",
};

export type FcOverride = { fc: string; state: string | null; region: Region | null };

/** State and region of a FC code ("ONT8" → CA, Pacific), from an admin override or the airport prefix. */
export function locateFc(fc: string, overrides: Map<string, FcOverride> = new Map()): { state: string | null; region: Region | null; guessed: boolean } {
  const code = fc.trim().toUpperCase();
  const o = overrides.get(code);
  if (o) return { state: o.state, region: o.region ?? regionOfState(o.state), guessed: false };
  const state = AIRPORT_STATE[code.slice(0, 3)] ?? null;
  return { state, region: regionOfState(state), guessed: true };
}

// ── Report parsing ──────────────────────────────────────────────────────

/** A tab-delimited report → rows keyed by header (headers lower-cased and trimmed). */
export function parseTsv(text: string): Array<Record<string, string>> {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) return [];
  const head = lines[0].split("\t").map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? "").trim().replace(/^"|"$/g, "")]));
  });
}

const num = (v: string | undefined) => {
  const n = Number((v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
/** Report dates come as YYYY-MM-DD, MM/DD/YYYY or ISO timestamps. */
export function toYmd(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

export type FcStockRow = { date: string; msku: string; asin: string; fnsku: string; fc: string; disposition: string; ending: number; inTransit: number; receipts: number; shipments: number };

/** Ledger summary aggregated by FC (the FC code is in "Location"). */
export function parseLedger(text: string): FcStockRow[] {
  return parseTsv(text)
    .map((r) => ({
      date: toYmd(r["date"]) ?? "",
      msku: r["msku"] ?? "",
      asin: r["asin"] ?? "",
      fnsku: r["fnsku"] ?? "",
      fc: (r["location"] ?? "").toUpperCase(),
      disposition: (r["disposition"] ?? "").toUpperCase(),
      ending: num(r["ending warehouse balance"]),
      inTransit: num(r["in transit between warehouses"]),
      receipts: num(r["receipts"]),
      shipments: Math.abs(num(r["customer shipments"])),
    }))
    .filter((r) => r.date && r.msku && r.fc);
}

export type ReservedRow = { msku: string; asin: string; reserved: number; customerOrders: number; fcProcessing: number; fcTransfers: number; staging: number };

/** Reserved inventory. Column names vary over time; any we don't know are ignored. */
export function parseReserved(text: string): ReservedRow[] {
  return parseTsv(text)
    .map((r) => ({
      msku: r["sku"] ?? "",
      asin: r["asin"] ?? "",
      reserved: num(r["reserved_qty"]),
      customerOrders: num(r["reserved_customerorders"]),
      fcProcessing: num(r["reserved_fc-processing"]),
      fcTransfers: num(r["reserved_fc-transfers"]),
      staging: num(r["reserved_staging"]),
    }))
    .filter((r) => r.msku);
}

export type ShipmentRow = { date: string; msku: string; state: string; fc: string; units: number };

/** Fulfilled shipments, reduced to date × SKU × ship-to state × FC. No names or addresses are kept. */
export function parseShipments(text: string): { rows: ShipmentRow[]; skipped: number } {
  const agg = new Map<string, ShipmentRow>();
  let skipped = 0;
  for (const r of parseTsv(text)) {
    const date = toYmd(r["shipment-date"]);
    const state = normalizeState(r["ship-state"]);
    const msku = r["sku"] ?? "";
    const country = (r["ship-country"] ?? "US").toUpperCase();
    if (!date || !state || !msku || (country && country !== "US")) {
      skipped++;
      continue;
    }
    const fc = (r["fulfillment-center-id"] ?? "").toUpperCase();
    const k = `${date}|${msku}|${state}|${fc}`;
    const row = agg.get(k) ?? { date, msku, state, fc, units: 0 };
    row.units += num(r["quantity-shipped"]) || 1;
    agg.set(k, row);
  }
  return { rows: [...agg.values()], skipped };
}

export type SpeedCounts = { total: number; sameDay: number; oneDay: number; twoDay: number };
export type SearchWeek = {
  weekStart: string;
  asin: string;
  impressions: SpeedCounts;
  clicks: SpeedCounts;
  /** Null for weeks stored before migration 0015 added cart adds. */
  cartAdds?: SpeedCounts | null;
  purchases: SpeedCounts;
  sales: number;
};

/** Search Catalog Performance report (WEEK) JSON. */
export function parseSearchCatalog(json: unknown): SearchWeek[] {
  const rows = (json as { dataByAsin?: unknown[] })?.dataByAsin;
  if (!Array.isArray(rows)) return [];
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return rows
    .map((raw) => {
      const r = raw as Record<string, Record<string, unknown> | string | undefined>;
      const imp = (r.impressionData ?? {}) as Record<string, unknown>;
      const clk = (r.clickData ?? {}) as Record<string, unknown>;
      const cart = (r.cartAddData ?? {}) as Record<string, unknown>;
      const pur = (r.purchaseData ?? {}) as Record<string, unknown>;
      const sales = pur.searchTrafficSales as { amount?: unknown } | undefined;
      return {
        weekStart: toYmd(String(r.startDate ?? "")) ?? "",
        asin: String(r.asin ?? ""),
        impressions: { total: n(imp.impressionCount), sameDay: n(imp.sameDayShippingImpressionCount), oneDay: n(imp.oneDayShippingImpressionCount), twoDay: n(imp.twoDayShippingImpressionCount) },
        clicks: { total: n(clk.clickCount), sameDay: n(clk.sameDayShippingClickCount), oneDay: n(clk.oneDayShippingClickCount), twoDay: n(clk.twoDayShippingClickCount) },
        cartAdds: { total: n(cart.cartAddCount), sameDay: n(cart.sameDayShippingCartAddCount), oneDay: n(cart.oneDayShippingCartAddCount), twoDay: n(cart.twoDayShippingCartAddCount) },
        purchases: { total: n(pur.purchaseCount), sameDay: n(pur.sameDayShippingPurchaseCount), oneDay: n(pur.oneDayShippingPurchaseCount), twoDay: n(pur.twoDayShippingPurchaseCount) },
        sales: n(sales?.amount),
      };
    })
    .filter((w) => w.weekStart && w.asin);
}

/** Share of a funnel step shown/sold with same-day, 1-day or 2-day delivery; null without data. */
export const fastShare = (c: SpeedCounts): number | null => (c.total > 0 ? Math.min(1, (c.sameDay + c.oneDay + c.twoDay) / c.total) : null);

/** The last complete Sunday–Saturday week before `today` (Search Catalog Performance weeks). */
export function lastFullWeek(today: string): { start: string; end: string } {
  const d = new Date(`${today}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 = Sunday
  const end = new Date(d);
  end.setUTCDate(d.getUTCDate() - dow - 1); // last Saturday
  const start = new Date(end);
  start.setUTCDate(end.getUTCDate() - 6);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

// ── Analysis ────────────────────────────────────────────────────────────

export type AsinRegional = {
  asin: string;
  mskus: string[];
  sellable: number;
  inTransit: number;
  byRegion: Record<Region, number>;
  unknownFcUnits: number;
  /** Units shipped per destination region in the demand window. */
  demand: Record<Region, number>;
  demandTotal: number;
  /** Share of units that shipped from a FC outside the customer's region. */
  crossRegionShare: number | null;
  /** Regions with ≥ GAP_MIN_SHARE of demand and no sellable stock. */
  gaps: Region[];
};

export const GAP_MIN_SHARE = 0.1;

const emptyRegions = (): Record<Region, number> => Object.fromEntries(REGIONS.map((r) => [r, 0])) as Record<Region, number>;

/**
 * Per ASIN: sellable units per region (latest ledger day), demand per region (shipments) and
 * the regions that buy it but hold none of it.
 */
export function regionalView(stock: FcStockRow[], shipments: ShipmentRow[], overrides: Map<string, FcOverride> = new Map()): AsinRegional[] {
  const latest = stock.reduce((m, r) => (r.date > m ? r.date : m), "");
  const skuAsin = new Map<string, string>();
  for (const r of stock) if (r.asin) skuAsin.set(r.msku, r.asin);
  const by = new Map<string, AsinRegional>();
  const get = (asin: string) => {
    let a = by.get(asin);
    if (!a) {
      a = { asin, mskus: [], sellable: 0, inTransit: 0, byRegion: emptyRegions(), unknownFcUnits: 0, demand: emptyRegions(), demandTotal: 0, crossRegionShare: null, gaps: [] };
      by.set(asin, a);
    }
    return a;
  };
  for (const r of stock) {
    if (r.date !== latest || !r.asin) continue;
    const a = get(r.asin);
    if (!a.mskus.includes(r.msku)) a.mskus.push(r.msku);
    a.inTransit += Math.max(0, r.inTransit);
    if (r.disposition !== "SELLABLE" || r.ending <= 0) continue;
    a.sellable += r.ending;
    const { region } = locateFc(r.fc, overrides);
    if (region) a.byRegion[region] += r.ending;
    else a.unknownFcUnits += r.ending;
  }
  const cross = new Map<string, { far: number; known: number }>();
  for (const s of shipments) {
    const asin = skuAsin.get(s.msku);
    const region = regionOfState(s.state);
    if (!asin || !region) continue;
    const a = get(asin);
    a.demand[region] += s.units;
    a.demandTotal += s.units;
    const from = s.fc ? locateFc(s.fc, overrides).region : null;
    if (from) {
      const c = cross.get(asin) ?? { far: 0, known: 0 };
      c.known += s.units;
      if (from !== region) c.far += s.units;
      cross.set(asin, c);
    }
  }
  for (const a of by.values()) {
    const c = cross.get(a.asin);
    a.crossRegionShare = c && c.known ? c.far / c.known : null;
    a.gaps = a.demandTotal ? REGIONS.filter((r) => a.demand[r] / a.demandTotal >= GAP_MIN_SHARE && a.byRegion[r] === 0) : [];
  }
  return [...by.values()].sort((x, y) => y.demandTotal - x.demandTotal || y.sellable - x.sellable);
}

export type FastTrend = { asin: string; lastWeek: string; last: number | null; baseline: number | null; change: number | null; impressions: number; weeks: Array<{ weekStart: string; share: number | null }> };

/** Fast-delivery share of impressions: the last week vs the average of the 4 weeks before. */
export function fastTrends(weeks: SearchWeek[]): FastTrend[] {
  const by = new Map<string, SearchWeek[]>();
  for (const w of weeks) by.set(w.asin, [...(by.get(w.asin) ?? []), w]);
  return [...by.entries()]
    .map(([asin, ws]) => {
      const sorted = ws.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
      const lastW = sorted.at(-1)!;
      const prior = sorted.slice(-5, -1).map((w) => fastShare(w.impressions)).filter((x): x is number => x != null);
      const last = fastShare(lastW.impressions);
      const baseline = prior.length ? prior.reduce((s, x) => s + x, 0) / prior.length : null;
      return {
        asin,
        lastWeek: lastW.weekStart,
        last,
        baseline,
        change: last != null && baseline != null ? last - baseline : null,
        impressions: lastW.impressions.total,
        weeks: sorted.slice(-8).map((w) => ({ weekStart: w.weekStart, share: fastShare(w.impressions) })),
      };
    })
    .sort((a, b) => (a.change ?? 0) - (b.change ?? 0));
}

/** A drop of ≥ 15 points, or to under half the baseline, with enough impressions to mean something. */
export const FAST_DROP_POINTS = 0.15;
export const MIN_IMPRESSIONS = 500;
export const isFastDrop = (t: FastTrend) =>
  t.impressions >= MIN_IMPRESSIONS && t.last != null && t.baseline != null && (t.baseline - t.last >= FAST_DROP_POINTS || (t.baseline > 0.2 && t.last < t.baseline / 2));

export type StockAlert = { severity: "bad" | "warn"; asin: string; kind: "fast_drop" | "region_gap" | "stuck" | "out"; title: string; detail: string; adSpend7d?: number };

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

/** Alerts for the page and the brand overview, most urgent first. `adSpend7d` = ASIN-level ad spend. */
export function stockAlerts(regional: AsinRegional[], trends: FastTrend[], reserved: ReservedRow[], adSpend7d: Map<string, number> = new Map()): StockAlert[] {
  const out: StockAlert[] = [];
  const spend = (asin: string) => adSpend7d.get(asin) ?? 0;
  for (const t of trends) {
    if (!isFastDrop(t)) continue;
    const s = spend(t.asin);
    out.push({
      severity: "bad",
      asin: t.asin,
      kind: "fast_drop",
      title: `Fast delivery dropped: ${pct(t.baseline)} → ${pct(t.last)} of impressions`,
      detail: `Week of ${t.lastWeek}, vs the 4 weeks before. Check the Prime badge and delivery promise${s ? `; $${s.toFixed(2)} ad spend in the last 7 days` : ""}.`,
      adSpend7d: s,
    });
  }
  for (const a of regional) {
    if (a.sellable === 0 && a.demandTotal > 0) {
      out.push({ severity: "bad", asin: a.asin, kind: "out", title: "No sellable FBA stock", detail: `${a.demandTotal} units shipped in the demand window; ${a.inTransit} in transit between warehouses.`, adSpend7d: spend(a.asin) });
      continue;
    }
    if (a.gaps.length) {
      const share = a.gaps.reduce((s, r) => s + a.demand[r], 0) / (a.demandTotal || 1);
      out.push({
        severity: share >= 0.25 ? "bad" : "warn",
        asin: a.asin,
        kind: "region_gap",
        title: `No local stock in ${a.gaps.join(", ")}`,
        detail: `${pct(share)} of units ship there${a.crossRegionShare != null ? `; ${pct(a.crossRegionShare)} of all units shipped from another region` : ""}.`,
        adSpend7d: spend(a.asin),
      });
    }
  }
  const resByAsin = new Map<string, number>();
  for (const r of reserved) resByAsin.set(r.asin, (resByAsin.get(r.asin) ?? 0) + r.fcProcessing + r.fcTransfers);
  for (const a of regional) {
    const stuck = a.inTransit + (resByAsin.get(a.asin) ?? 0);
    const total = stuck + a.sellable;
    if (stuck >= 50 && total > 0 && stuck / total >= 0.3) {
      out.push({ severity: "warn", asin: a.asin, kind: "stuck", title: `${stuck.toLocaleString("en-US")} units moving or processing`, detail: `${pct(stuck / total)} of this ASIN's stock is in transfer or FC processing, not sellable yet.` });
    }
  }
  const rank = { bad: 0, warn: 1 };
  return out.sort((x, y) => rank[x.severity] - rank[y.severity] || (y.adSpend7d ?? 0) - (x.adSpend7d ?? 0));
}

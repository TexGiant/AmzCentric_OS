/*
 * The hover details on the funnel visuals, as plain data (pure, so the pages and the tests share it).
 * A line is left out when Amazon hasn't given us the number; it's never shown as zero.
 */
import { compact, int, money, pct } from "@/lib/format";
import { MIN_VOLUME, STEP_LABELS, STEP_PROBLEM, buildFunnel, leakUpside, type AdCounts, type FunnelInput, type Journey, type JourneyStage, type StepKey } from "@/lib/funnel/rules";

export type TipLine = { label: string; value: string; dot?: "ads" | "organic"; tone?: "good" | "bad" };
export type Tip = { title: string; sub?: string; lines: TipLine[]; note?: string };

/** One product (or the brand) with what its hover details compare against. */
export type TipContext = {
  input: FunnelInput;
  journey: Journey;
  /** The same product in the prior period; null when it had no data. */
  prev: { input: FunnelInput; journey: Journey } | null;
  /** Turns a prior-period search count into this period's length (full weeks can differ: 4 now, 3 before). */
  prevScale: number;
  /** The whole brand; null when this is the brand itself. */
  brand: { input: FunnelInput; journey: Journey } | null;
};

const div = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || b <= 0 ? null : a / b);
const signed = (v: number, digits = 1) => {
  const size = Math.abs(v * 100).toFixed(digits);
  return `${Number(size) === 0 ? "" : v > 0 ? "+" : "−"}${size}%`;
};
const tone = (v: number, invert = false): TipLine["tone"] => (Math.abs(v) < 0.005 ? undefined : v > 0 !== invert ? "good" : "bad");
const changeOf = (now: number | null, before: number | null) => (now == null || before == null || before === 0 ? null : now / before - 1);
const isCtr = (k: StepKey) => k === "searchCtr" || k === "adCtr";
export const stepPct = (k: StepKey | null, v: number | null) => pct(v, k && isCtr(k) ? 2 : 1);
export const bigNumber = (v: number) => (v >= 100000 ? compact(v) : int(v));

/** The ad numbers that cover the same days as the diagram. */
const adsOf = (i: FunnelInput, mode: Journey["mode"]): AdCounts => (mode === "search" && i.adsInWeeks ? i.adsInWeeks : i.ads);

/** What ads cost to reach a stage: per 1,000 impressions, per click, per unit. */
export function stageCost(input: FunnelInput, mode: Journey["mode"], key: JourneyStage["key"]): { value: number; unit: string } | null {
  const a = adsOf(input, mode);
  const v = key === "impressions" ? div(a.cost * 1000, a.impressions) : key === "clicks" ? div(a.cost, a.clicks) : key === "orders" ? div(a.cost, a.units) : null;
  return v == null ? null : { value: v, unit: { impressions: "per 1,000 impressions", clicks: "per click", cartAdds: "", orders: "per unit" }[key] };
}

export function stageTip(c: TipContext, index: number): Tip {
  const s = c.journey.stages[index];
  if (s.value == null)
    return { title: s.label, lines: [], note: "Amazon hasn't given us this number yet. It needs Brand Analytics, which counts how many shoppers add the product to their cart from search." };
  const lines: TipLine[] = [{ label: "Total", value: int(s.value) }];
  if (s.ads != null && s.organic != null && s.value > 0) {
    lines.push({ label: "From ads", value: `${int(s.ads)} · ${pct(s.ads / s.value, 0)}`, dot: "ads" });
    lines.push({ label: "Organic (est.)", value: `${int(s.organic)} · ${pct(s.organic / s.value, 0)}`, dot: "organic" });
  }
  const first = c.journey.stages[0].value;
  const ofFirst = index > 0 ? div(s.value, first) : null;
  if (ofFirst != null) lines.push({ label: "Of all impressions", value: pct(ofFirst, ofFirst < 0.001 ? 3 : 2) });
  const comparable = c.prev?.journey.mode === c.journey.mode ? c.prev.journey.stages[index].value : null;
  const ch = changeOf(s.value, comparable == null ? null : comparable * (c.journey.mode === "search" ? c.prevScale : 1));
  if (ch != null) lines.push({ label: "Vs prior period", value: signed(ch), tone: tone(ch) });
  const share = c.brand?.journey.mode === c.journey.mode ? div(s.value, c.brand.journey.stages[index].value) : null;
  if (share != null) lines.push({ label: "Share of the brand", value: pct(share, 0) });
  const cost = stageCost(c.input, c.journey.mode, s.key);
  if (cost) lines.push({ label: `Ad cost ${cost.unit}`, value: money(cost.value) });
  if (s.key === "orders") {
    const a = adsOf(c.input, c.journey.mode);
    const acos = div(a.cost, a.sales);
    if (acos != null) lines.push({ label: "ACOS", value: pct(acos) });
    const price = c.journey.mode === "search" ? div(c.input.search?.sales, s.value) : div(a.sales, a.units);
    if (price != null) lines.push({ label: "Average sale", value: money(price) });
  }
  return { title: s.label, lines, note: s.ads == null ? "Amazon doesn't give a usable ads and organic split for this stage." : undefined };
}

const rateOf = (i: FunnelInput, k: StepKey) => buildFunnel(i).steps.find((s) => s.key === k)!;

/** Counts on each side of a step. */
function sides(i: FunnelInput, k: StepKey): [number, number] | null {
  const { ads: a, search: s, traffic: t } = i;
  if (k === "adCtr") return [a.impressions, a.clicks];
  if (k === "adCvr") return [a.clicks, a.units];
  if (k === "unitSession") return t ? [t.sessions, t.units] : null;
  if (!s) return null;
  if (k === "searchCtr") return [s.impressions, s.clicks];
  if (s.cartAdds == null) return null;
  return k === "clickToCart" ? [s.clicks, s.cartAdds] : [s.cartAdds, s.purchases];
}

export function stepTip(c: TipContext, k: StepKey): Tip {
  const now = rateOf(c.input, k);
  const title = STEP_LABELS[k];
  if (now.rate == null) return { title, lines: [], note: "No data for this step in these dates." };
  const lines: TipLine[] = [{ label: "Rate", value: stepPct(k, now.rate) }];
  const avg = c.brand ? rateOf(c.brand.input, k).rate : null;
  if (avg) {
    const gap = now.rate / avg - 1;
    lines.push({ label: "Brand average", value: stepPct(k, avg) }, { label: "Vs brand", value: signed(gap, 0), tone: tone(gap) });
  }
  const before = c.prev ? rateOf(c.prev.input, k).rate : null;
  const ch = changeOf(now.rate, before);
  if (ch != null) lines.push({ label: "Prior period", value: `${stepPct(k, before)} (${signed(ch)})`, tone: tone(ch) });
  const n = sides(c.input, k);
  if (n) {
    lines.push({ label: "Went on", value: `${int(n[1])} of ${int(n[0])}` });
    if (n[0] > n[1]) lines.push({ label: "Dropped off", value: `${int(n[0] - n[1])} · ${pct(1 - n[1] / n[0], isCtr(k) ? 2 : 0)}` });
  }
  if (now.volume < MIN_VOLUME[k]) return { title, lines, note: "Too little traffic to judge this step yet." };
  const up = avg && now.rate < avg ? leakUpside(c.input, { step: k, label: title, rate: now.rate, brandRate: avg, ratio: now.rate / avg }) : null;
  if (up) lines.push({ label: "At the brand's rate", value: up.sales != null ? `about +${money(up.sales, 0)}` : `about +${int(up.units)} units` });
  return { title, lines, note: avg && now.rate / avg < 0.75 ? STEP_PROBLEM[k].hint : undefined };
}

/** The whole funnel in one card, for the small funnels in the list. */
export function funnelTip(c: TipContext, name: string): Tip {
  const lines = c.journey.stages.map((s): TipLine => ({ label: s.label, value: s.value == null ? "Waiting for Amazon" : s.rate == null ? bigNumber(s.value) : `${bigNumber(s.value)} · ${stepPct(s.step, s.rate)}` }));
  const [first, last] = [c.journey.stages[0].value, c.journey.stages[3].value];
  if (first && last) lines.push({ label: "One sale every", value: `${int(first / last)} impressions` });
  return { title: name, sub: c.journey.mode === "search" ? "All search traffic" : "Ads only", lines };
}

export function salesTip(c: TipContext): Tip {
  const { ads, traffic } = c.input;
  const lines: TipLine[] = [];
  if (traffic) {
    lines.push({ label: "Total sales", value: money(traffic.sales) });
    if (ads.sales <= traffic.sales && traffic.sales > 0) {
      lines.push({ label: "From ads", value: `${money(ads.sales)} · ${pct(ads.sales / traffic.sales, 0)}`, dot: "ads" });
      lines.push({ label: "Organic (est.)", value: `${money(traffic.sales - ads.sales)} · ${pct(1 - ads.sales / traffic.sales, 0)}`, dot: "organic" });
    }
  } else lines.push({ label: "Ad sales", value: money(ads.sales) });
  const ch = changeOf(ads.sales, c.prev?.input.ads.sales ?? null);
  if (ch != null) lines.push({ label: "Ad sales vs prior period", value: signed(ch), tone: tone(ch) });
  const share = c.brand ? (traffic ? div(traffic.sales, c.brand.input.traffic?.sales) : div(ads.sales, c.brand.input.ads.sales)) : null;
  if (share != null) lines.push({ label: "Share of the brand", value: pct(share, 0) });
  lines.push({ label: "Ad spend", value: money(ads.cost) });
  const acos = div(ads.cost, ads.sales);
  if (acos != null) lines.push({ label: "ACOS", value: pct(acos) });
  const tacos = div(ads.cost, traffic?.sales);
  if (tacos != null) lines.push({ label: "TACOS", value: pct(tacos) });
  return { title: "Sales", lines };
}

export function splitTip(title: string, ads: number, organic: number, isMoney: boolean): Tip {
  const total = ads + organic;
  const f = (v: number) => `${isMoney ? money(v) : int(v)}${total > 0 ? ` · ${pct(v / total)}` : ""}`;
  return {
    title,
    lines: [
      { label: "Total", value: isMoney ? money(total) : int(total) },
      { label: "From ads", value: f(ads), dot: "ads" },
      { label: "Organic (est.)", value: f(organic), dot: "organic" },
    ],
  };
}

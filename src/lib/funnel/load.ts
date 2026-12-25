import "server-only";
import { cache } from "react";
import { data, type ProductRow } from "@/lib/data";
import { addDays, chunkRange } from "@/lib/dates";
import { sum, type Totals } from "@/lib/metrics";
import {
  ZERO_ADS,
  addAds,
  biggestLeak,
  buildFunnel,
  buildJourney,
  combineInputs,
  hasEnoughVolume,
  leakUpside,
  searchByAsin,
  trafficByAsin,
  weeksInside,
  type AdCounts,
  type Funnel,
  type FunnelInput,
  type Journey,
  type Leak,
} from "@/lib/funnel/rules";
import { funnelData } from "@/lib/funnel/store";

/** Everything the funnel pages show for one brand and range (callers check access to the brand first). */

export type ProductFunnel = {
  asin: string;
  name: string;
  input: FunnelInput;
  funnel: Funnel;
  journey: Journey;
  leak: Leak | null;
  upside: { units: number; sales: number | null } | null;
  /** attention = a step leaks; low = too little traffic to judge. */
  status: "attention" | "ok" | "low";
  /** All sales when Seller Central gives them, otherwise ad sales. */
  sales: number;
};

const asAds = (p: ProductRow): AdCounts => ({ impressions: p.impressions, clicks: p.clicks, units: p.units, orders: p.orders, sales: p.sales, cost: p.cost });

export const loadFunnel = cache(async (slug: string, from: string, to: string) => {
  const seller = await funnelData(slug, from, to);

  // Brand Analytics comes in Sunday–Saturday weeks: use the ones fully inside the range.
  const weekStarts = weeksInside(
    seller.weeks.map((w) => w.weekStart),
    from,
    to,
  );
  const weekFrom = weekStarts[0] ?? null;
  const weekTo = weekStarts.length ? addDays(weekStarts.at(-1)!, 6) : null;
  const [ads, adsWeeks] = await Promise.all([
    data().products(slug, from, to),
    weekFrom && weekTo ? data().products(slug, weekFrom, weekTo) : Promise.resolve([]),
  ]);

  const label = new Map(ads.map((p) => [p.asin, (p.sku ?? "").split(" · ").at(-1) || p.asin]));
  const adsBy = new Map(ads.map((p) => [p.asin, asAds(p)]));
  const adsWeeksBy = new Map(adsWeeks.map((p) => [p.asin, asAds(p)]));
  const trafficBy = trafficByAsin(seller.traffic);
  const searchBy = searchByAsin(seller.weeks.filter((w) => weekStarts.includes(w.weekStart)));

  const asins = [...new Set([...adsBy.keys(), ...trafficBy.keys(), ...searchBy.keys()])];
  const inputs: FunnelInput[] = asins.map((asin) => ({
    asin,
    ads: adsBy.get(asin) ?? ZERO_ADS,
    adsInWeeks: searchBy.has(asin) ? addAds(ZERO_ADS, adsWeeksBy.get(asin) ?? {}) : null,
    traffic: trafficBy.get(asin) ?? null,
    search: searchBy.get(asin) ?? null,
  }));
  const brandInput = combineInputs("brand", inputs);
  const brandFunnel = buildFunnel(brandInput);
  const products = inputs
    .map((input): ProductFunnel => {
      const funnel = buildFunnel(input);
      const leak = biggestLeak(funnel, brandFunnel);
      return {
        asin: input.asin,
        name: label.get(input.asin) ?? input.asin,
        input,
        funnel,
        journey: buildJourney(input),
        leak,
        upside: leak && leakUpside(input, leak),
        status: leak ? "attention" : hasEnoughVolume(funnel) ? "ok" : "low",
        sales: input.traffic?.sales ?? input.ads.sales,
      };
    })
    .sort((a, b) => b.sales - a.sales);

  return {
    products,
    brandInput,
    brandFunnel,
    brandJourney: buildJourney(brandInput),
    linked: seller.linked,
    ready: seller.ready,
    trafficThrough: seller.trafficThrough,
    hasTraffic: seller.traffic.length > 0,
    hasSearch: weekStarts.length > 0,
    weekFrom,
    weekTo,
  };
});

export type FunnelPageData = Awaited<ReturnType<typeof loadFunnel>>;

/** Sponsored Products totals for the prior period: the whole brand, or one product. */
export async function priorAds(slug: string, from: string, to: string, asin?: string): Promise<Totals> {
  const rows = await data().products(slug, from, to);
  return sum(asin ? rows.filter((r) => r.asin === asin) : rows);
}

export type RatePoint = { date: string; to: string; ctr: number | null; brandCtr: number | null; cvr: number | null; brandCvr: number | null };

/** Ad click rate and conversion over time for one product next to the brand, in at most 10 equal slices. */
export async function adRateTrend(slug: string, asin: string, from: string, to: string, days: number): Promise<RatePoint[]> {
  const slices = chunkRange(from, to, Math.max(1, Math.ceil(days / 10)));
  const div = (a: number, b: number) => (b > 0 ? a / b : null);
  return Promise.all(
    slices.map(async ([a, b]) => {
      const rows = await data().products(slug, a, b);
      const brand = sum(rows);
      const own = sum(rows.filter((r) => r.asin === asin));
      return {
        date: a,
        to: b,
        ctr: div(own.clicks, own.impressions),
        brandCtr: div(brand.clicks, brand.impressions),
        cvr: div(own.units, own.clicks),
        brandCvr: div(brand.units, brand.clicks),
      };
    }),
  );
}


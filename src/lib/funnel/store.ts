import "server-only";
import { demoSource } from "@/lib/data/demo";
import { addDays } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { lastFullWeek, type SearchWeek, type SpeedCounts } from "@/lib/stock/rules";
import type { TrafficRow } from "@/lib/funnel/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Seller Central data the product funnel needs, for one brand and range
 * (service role: callers check access to the brand first).
 * Demo mode generates a sample with a few typical leaks so the page can be tried without SP-API.
 */

export type FunnelData = {
  /** Brand linked to a Seller Central account. */
  linked: boolean;
  /** Migrations 0012 and 0015 ran. */
  ready: boolean;
  traffic: TrafficRow[];
  /** Search Catalog weeks that start inside the range (the page keeps the full ones). */
  weeks: SearchWeek[];
  /** Latest day with Sales & Traffic data (any range), to say how fresh it is. */
  trafficThrough: string | null;
};

const MISSING = new Set(["42P01", "PGRST205", "42703", "PGRST204"]);

async function supabaseData(brand: string, from: string, to: string): Promise<FunnelData> {
  const db = createAdminClient();
  const empty: FunnelData = { linked: false, ready: true, traffic: [], weeks: [], trafficThrough: null };
  const link = await db.from("brand_sp_links").select("brand_slug").eq("brand_slug", brand).maybeSingle();
  if (link.error && MISSING.has(link.error.code)) return { ...empty, ready: false };
  if (link.error) throw new Error(link.error.message);
  if (!link.data) return empty;

  const [traffic, latest, weeks] = await Promise.all([
    db.from("asin_traffic_daily").select("*").eq("brand_slug", brand).gte("date", from).lte("date", to).limit(50000),
    db.from("asin_traffic_daily").select("date").eq("brand_slug", brand).order("date", { ascending: false }).limit(1).maybeSingle(),
    db.from("search_catalog_weekly").select("*").eq("brand_slug", brand).gte("week_start", from).lte("week_start", to).limit(20000),
  ]);
  if (traffic.error && MISSING.has(traffic.error.code)) return { ...empty, linked: true, ready: false };
  for (const r of [traffic, latest, weeks]) if (r.error) throw new Error(r.error.message);

  type R = Record<string, unknown>;
  return {
    linked: true,
    ready: true,
    trafficThrough: (latest.data?.date as string | undefined) ?? null,
    traffic: ((traffic.data ?? []) as R[]).map((r) => ({
      date: r.date as string,
      asin: r.asin as string,
      parentAsin: (r.parent_asin as string) ?? null,
      sessions: Number(r.sessions),
      pageViews: Number(r.page_views),
      units: Number(r.units_ordered),
      orderItems: Number(r.total_order_items),
      sales: Number(r.ordered_sales),
      buyBoxPct: r.buy_box_pct == null ? null : Number(r.buy_box_pct),
    })),
    weeks: ((weeks.data ?? []) as R[]).map((r) => ({
      weekStart: r.week_start as string,
      asin: r.asin as string,
      impressions: r.impressions as SpeedCounts,
      clicks: r.clicks as SpeedCounts,
      cartAdds: (r.cart_adds as SpeedCounts | null) ?? null,
      purchases: r.purchases as SpeedCounts,
      sales: Number(r.sales),
    })),
  };
}

// ── Demo ────────────────────────────────────────────────────────────────

function rand(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

/** Per product: [search impressions ÷ ad impressions, sessions per ad click, click→cart, cart→purchase]. */
const DEMO_SHAPES: Array<[number, number, number, number]> = [
  [3.2, 2.6, 0.11, 0.55], // healthy, mostly organic
  [2.6, 2.1, 0.045, 0.5], // shoppers click but few add to cart (price or listing)
  [1.25, 1.15, 0.1, 0.52], // almost all traffic is paid
  [2.9, 2.4, 0.1, 0.28], // carts abandoned (shipping speed, coupon, competitor)
];
const one = (t: number): SpeedCounts => ({ total: Math.round(t), sameDay: 0, oneDay: Math.round(t * 0.4), twoDay: Math.round(t * 0.35) });

/** This sample brand has no Seller Central reports yet, to see the page on ad data alone. */
const DEMO_ADS_ONLY = "bloomwell";

async function demoData(brand: string, from: string, to: string): Promise<FunnelData> {
  if (brand === DEMO_ADS_ONLY) return { linked: true, ready: true, traffic: [], weeks: [], trafficThrough: null };
  const products = await demoSource.products(brand, from, to);
  const traffic: TrafficRow[] = products.map((p, i) => {
    const [, perClick, , ] = DEMO_SHAPES[i % DEMO_SHAPES.length];
    const sessions = Math.round(p.clicks * perClick);
    // Organic sessions convert a little better than paid ones.
    const units = Math.round(p.units + (sessions - p.clicks) * (p.clicks ? (p.units / p.clicks) * 1.15 : 0.1));
    const aov = p.units ? p.sales / p.units : 25;
    return { date: from, asin: p.asin, parentAsin: null, sessions, pageViews: Math.round(sessions * 1.3), units, orderItems: units, sales: Math.round(units * aov * 100) / 100, buyBoxPct: i === 3 ? 82 : 97 + rand(p.asin) * 3 };
  });

  const weeks: SearchWeek[] = [];
  let w = lastFullWeek(addDays(to, 1)).start;
  while (w >= from) {
    const wp = await demoSource.products(brand, w, addDays(w, 6));
    wp.forEach((p, i) => {
      const [impMult, , toCart, toBuy] = DEMO_SHAPES[i % DEMO_SHAPES.length];
      const impressions = p.impressions * impMult * (0.9 + rand(`${p.asin}${w}`) * 0.2);
      const clicks = Math.max(p.clicks, impressions * (i === 3 ? 0.0028 : 0.0042));
      const cart = clicks * toCart;
      const purchases = cart * toBuy;
      weeks.push({ weekStart: w, asin: p.asin, impressions: one(impressions), clicks: one(clicks), cartAdds: one(cart), purchases: one(purchases), sales: Math.round(purchases * 28 * 100) / 100 });
    });
    w = addDays(w, -7);
  }
  return { linked: true, ready: true, traffic, weeks, trafficThrough: to };
}

export function funnelData(brand: string, from: string, to: string): Promise<FunnelData> {
  return isDemoMode() ? demoData(brand, from, to) : supabaseData(brand, from, to);
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Totals } from "@/lib/metrics";
import type { ProductInfo } from "@/lib/products/rules";
import { salesStatus, type HourSales } from "@/lib/sales/rules";
import type {
  ActionEntry,
  Brand,
  CampaignRow,
  DailyPoint,
  DataSource,
  Goal,
  HourPoint,
  ProductRow,
  ProductSales,
  SearchTermRow,
} from "@/lib/data/types";

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);

function totals(r: Row): Totals {
  return {
    impressions: n(r.impressions),
    clicks: n(r.clicks),
    cost: n(r.cost),
    sales: n(r.sales),
    orders: n(r.orders),
    units: n(r.units),
  };
}

/** Table or function from a migration that hasn't been run yet. */
const MISSING = new Set(["42P01", "42883", "PGRST205", "PGRST202"]);

type GetDb = () => Promise<SupabaseClient> | SupabaseClient;

async function rpcWith(getDb: GetDb, fn: string, args: Record<string, unknown>): Promise<Row[]> {
  const db = await getDb();
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return (data ?? []) as Row[];
}

/**
 * Data source over a Supabase client. The dashboard uses the signed-in user's client
 * (RLS applies); the Claude connector uses the service-role client after verifying
 * the caller's OAuth token itself.
 */
export function makeSupabaseSource(getDb: GetDb): DataSource {
  const rpc = (fn: string, args: Record<string, unknown>) => rpcWith(getDb, fn, args);
  /** Total sales are an extra: before migration 0018 the pages work on ad sales alone. */
  const salesRpc = async (fn: string, args: Record<string, unknown>): Promise<Row[]> => {
    const { data, error } = await (await getDb()).rpc(fn, args);
    if (error && !MISSING.has(error.code)) throw new Error(`${fn}: ${error.message}`);
    return (data ?? []) as Row[];
  };
  return {
  async listBrands() {
    const db = await getDb();
    const { data, error } = await db
      .from("brands")
      .select("slug, name, amazon_profiles(country_code, enabled)")
      .order("name");
    if (error) throw error;
    return (data ?? []).map((b): Brand => {
      const profiles = ((b.amazon_profiles ?? []) as { country_code: string; enabled: boolean }[]).filter((p) => p.enabled);
      return {
        slug: b.slug,
        name: b.name,
        profileCount: profiles.length,
        countries: [...new Set(profiles.map((p) => p.country_code).filter(Boolean))],
      };
    });
  },

  async brandStatus(brand) {
    const db = await getDb();
    const [{ count }, through, campaigns, stream, spLink, sales] = await Promise.all([
      db.from("amazon_profiles").select("profile_id", { count: "exact", head: true }).eq("brand_slug", brand).eq("enabled", true),
      db.rpc("brand_data_through", { p_brand: brand }),
      db.from("amazon_profiles").select("profile_id, timezone, marketplace_id, country_code").eq("brand_slug", brand).eq("enabled", true),
      // Raw Stream tables are admin-only under RLS; this function checks the brand itself.
      db.rpc("brand_stream_last_hour", { p_brand: brand }),
      // Seller Central link (table from migration 0012; before that the error just reads as "not connected").
      db.from("brand_sp_links").select("brand_slug").eq("brand_slug", brand).maybeSingle(),
      db.from("sales_sync").select("marketplace_id, from_date, through_date, problem").eq("brand_slug", brand).eq("asin", ""),
    ]);
    if (sales.error && !MISSING.has(sales.error.code)) console.error(`sales status for ${brand} failed`, sales.error);
    const streamLastHour = (stream.data as string | null) ?? null;
    return {
      profiles: count ?? 0,
      dataThrough: (through.data as string | null) ?? null,
      streamLastHour,
      spApiConnected: !!spLink.data,
      timezone: (campaigns.data?.[0]?.timezone as string) ?? "America/Los_Angeles",
      sales: salesStatus(
        !!spLink.data,
        (campaigns.data ?? []).map((p) => ({ marketplace: p.marketplace_id as string | null, country: p.country_code as string | null })),
        (sales.data ?? []).map((s) => ({ marketplace: s.marketplace_id as string, from: s.from_date, through: s.through_date, problem: s.problem })),
      ),
    };
  },

  async brandDaily(brand, from, to) {
    const rows = await rpc("brand_daily", { p_brand: brand, p_from: from, p_to: to });
    return rows.map((r): DailyPoint => ({
      date: String(r.date),
      ...totals(r),
      totalSales: r.total_sales == null ? null : n(r.total_sales),
      totalOrders: r.total_orders == null ? null : n(r.total_orders),
    }));
  },

  async campaigns(brand, from, to) {
    const rows = await rpc("campaign_summary", { p_brand: brand, p_from: from, p_to: to });
    return rows.map((r): CampaignRow => ({
      campaignId: String(r.campaign_id),
      name: (r.name as string) ?? String(r.campaign_id),
      adProduct: String(r.ad_product ?? "SP"),
      state: (r.state as string) ?? null,
      budget: r.budget == null ? null : n(r.budget),
      ...totals(r),
    }));
  },

  async searchTerms(brand, from, to) {
    const rows = await rpc("search_term_summary", { p_brand: brand, p_from: from, p_to: to, p_limit: 1000 });
    return rows.map((r): SearchTermRow => ({
      searchTerm: String(r.search_term),
      targeting: String(r.targeting ?? ""),
      matchType: (r.match_type as string) ?? null,
      campaignId: String(r.campaign_id),
      campaignName: (r.campaign_name as string) ?? String(r.campaign_id),
      ...totals(r),
    }));
  },

  async products(brand, from, to) {
    const rows = await rpc("product_summary", { p_brand: brand, p_from: from, p_to: to });
    return rows.map((r): ProductRow => ({ asin: String(r.asin), sku: (r.sku as string) ?? null, ...totals(r) }));
  },

  async productInfo(brand) {
    const db = await getDb();
    const out: ProductInfo[] = [];
    // The API returns at most 1,000 rows a call, so read in pages.
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from("product_info")
        .select("asin, title, image_url, profile:amazon_profiles!inner(country_code, brand_slug, enabled)")
        .eq("profile.brand_slug", brand)
        .eq("profile.enabled", true)
        .order("asin")
        .order("profile_id")
        .range(from, from + 999);
      // Before migration 0016 products simply go by their SKU.
      if (error && (error.code === "42P01" || error.code === "PGRST205")) return [];
      if (error) throw new Error(`product_info: ${error.message}`);
      for (const r of data ?? []) {
        const p = (Array.isArray(r.profile) ? r.profile[0] : r.profile) as { country_code: string | null } | null;
        out.push({ asin: r.asin, title: r.title, imageUrl: r.image_url, country: p?.country_code ?? null });
      }
      if ((data ?? []).length < 1000) return out;
    }
  },

  async productSales(brand, from, to) {
    const rows = await salesRpc("product_sales", { p_brand: brand, p_from: from, p_to: to });
    return rows.map((r): ProductSales => ({ asin: String(r.asin), totalSales: n(r.sales), totalOrders: n(r.orders), totalUnits: n(r.units) }));
  },

  async hourlySales(brand, from, to) {
    const rows = await salesRpc("brand_sales_hourly", { p_brand: brand, p_from: from, p_to: to });
    return rows.map((r): HourSales => ({ date: String(r.date), hour: n(r.hour), sales: n(r.sales), orders: n(r.orders), units: n(r.units) }));
  },

  async hourly(brand, day) {
    const rows = await rpc("hourly_summary", { p_brand: brand, p_day: day });
    return rows.map((r): HourPoint => ({
      hour: n(r.hour),
      impressions: n(r.impressions),
      clicks: n(r.clicks),
      cost: n(r.cost),
      sales: n(r.sales),
      orders: n(r.orders),
    }));
  },

  async window(brand, campaignId, from, to) {
    const rows = await rpc("metrics_window", { p_brand: brand, p_campaign: campaignId, p_from: from, p_to: to });
    return rows[0] ? totals(rows[0]) : { impressions: 0, clicks: 0, cost: 0, sales: 0, orders: 0, units: 0 };
  },

  async actions(brand, limit = 100) {
    const db = await getDb();
    const { data, error } = await db
      .from("action_log")
      .select("id, action_date, category, description, campaign_id, campaign_name, author_email")
      .eq("brand_slug", brand)
      .order("action_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data ?? []).map((a): ActionEntry => ({
      id: a.id,
      actionDate: a.action_date,
      category: a.category,
      description: a.description,
      campaignId: a.campaign_id,
      campaignName: a.campaign_name,
      authorEmail: a.author_email,
    }));
  },

  async goal(brand, month) {
    const db = await getDb();
    const { data } = await db.from("goals").select("*").eq("brand_slug", brand).eq("month", month).maybeSingle();
    if (!data) return null;
    return {
      month: data.month,
      salesTarget: data.sales_target == null ? null : n(data.sales_target),
      spendBudget: data.spend_budget == null ? null : n(data.spend_budget),
      acosTarget: data.acos_target == null ? null : n(data.acos_target),
    } satisfies Goal;
  },
};
}

export const supabaseSource: DataSource = makeSupabaseSource(createClient);
export const adminSource: DataSource = makeSupabaseSource(createAdminClient);

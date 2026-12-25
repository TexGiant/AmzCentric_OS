import "server-only";
import { adsRequest, AdsApiError, type AdsAccount } from "@/lib/amazon/ads";
import { parseMetadata } from "@/lib/products/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/*
 * Looks up product titles and pictures (Ads API POST /product/metadata, read-only) for products that
 * have none yet, or an old one. Runs after the ads reports are polled, and does nothing when every
 * product is up to date. A failed batch isn't marked as checked, so the next run tries it again.
 */

const BATCH = 50;
const PER_RUN = 500;
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);

export type ProductSyncResult = { checked: number; named: number; errors: string[]; skipped?: string };

export async function syncProductInfo(deadline?: number): Promise<ProductSyncResult> {
  const db = createAdminClient();
  const result: ProductSyncResult = { checked: 0, named: 0, errors: [] };
  const todo = await db.rpc("product_info_todo", { p_limit: PER_RUN });
  if (todo.error && MISSING.has(todo.error.code)) return { ...result, skipped: "migration 0016 hasn't run" };
  if (todo.error) throw new Error(todo.error.message);

  const byProfile = new Map<string, string[]>();
  for (const r of (todo.data ?? []) as Array<{ profile_id: string; asin: string }>) byProfile.set(r.profile_id, [...(byProfile.get(r.profile_id) ?? []), r.asin]);
  if (!byProfile.size) return result;

  const { data: profiles, error } = await db
    .from("amazon_profiles")
    .select("profile_id, account:amazon_accounts(id, region, refresh_token)")
    .in("profile_id", [...byProfile.keys()]);
  if (error) throw new Error(error.message);

  for (const p of profiles ?? []) {
    const profileId = p.profile_id as string;
    const account = (Array.isArray(p.account) ? p.account[0] : p.account) as AdsAccount;
    const asins = byProfile.get(profileId) ?? [];
    for (let i = 0; i < asins.length; i += BATCH) {
      if (deadline && Date.now() > deadline) return result;
      const asked = asins.slice(i, i + BATCH);
      try {
        const res = await adsRequest<unknown>(account, "/product/metadata", {
          method: "POST",
          profileId,
          contentType: "application/vnd.productmetadatarequest.v1+json",
          accept: "application/vnd.productmetadataresponse.v1+json",
          // An ASIN can come back once per SKU, so leave room for more rows than ASINs.
          body: { asins: asked, checkItemDetails: true, pageIndex: 0, pageSize: 300 },
        });
        const found = parseMetadata(res, asked);
        const saved = await db
          .from("product_info")
          .upsert([...found].map(([asin, f]) => ({ profile_id: profileId, asin, title: f.title, image_url: f.imageUrl, checked_at: new Date().toISOString() })), { onConflict: "profile_id,asin" });
        if (saved.error) throw new Error(saved.error.message);
        result.checked += asked.length;
        result.named += [...found.values()].filter((f) => f.title).length;
      } catch (e) {
        const msg = e instanceof AdsApiError ? `${e.message}: ${e.body.slice(0, 300)}` : e instanceof Error ? e.message : String(e);
        console.error("product info lookup failed", profileId, e);
        result.errors.push(`${profileId}: ${msg}`);
        break; // the same profile would most likely fail again
      }
    }
  }
  return result;
}

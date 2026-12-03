import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSpRegion, type SpRegion } from "@/lib/spapi/client";

export const isRegionKey = isSpRegion;

/** Store a one-time state for the Seller Central authorization flow (10 minutes). */
export async function newSpState(userId: string, region: SpRegion, state: string): Promise<string> {
  const db = createAdminClient();
  await db.from("sp_oauth_states").delete().lt("expires_at", new Date().toISOString());
  const { error } = await db.from("sp_oauth_states").insert({ state, user_id: userId, region, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  if (error) throw new Error(error.message);
  return state;
}

/** Consume a state: it must exist, belong to this user and not have expired. */
export async function takeSpState(state: string, userId: string): Promise<SpRegion | null> {
  const { data } = await createAdminClient().from("sp_oauth_states").delete().eq("state", state).select().maybeSingle();
  if (!data || data.user_id !== userId || Date.parse(data.expires_at) < Date.now() || !isSpRegion(data.region)) return null;
  return data.region;
}

/** Amazon's Seller Central domains (one per store), plus the shared European one. */
const SELLER_CENTRAL_TLDS = ["com", "ca", "com.mx", "com.br", "co.uk", "de", "fr", "it", "es", "nl", "se", "pl", "com.be", "com.tr", "ae", "sa", "eg", "in", "co.jp", "com.au", "sg"];
const SELLER_CENTRAL_HOSTS = new Set(["sellercentral-europe.amazon.com", ...SELLER_CENTRAL_TLDS.map((t) => `sellercentral.amazon.${t}`)]);

/** Only Amazon's own Seller Central hosts may receive the user back (no open redirect). */
export function isSellerCentralCallback(raw: string | null): URL | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null; // not a URL at all
  }
  return u.protocol === "https:" && SELLER_CENTRAL_HOSTS.has(u.hostname) ? u : null;
}

export function regionOfSellerCentral(host: string): SpRegion {
  if (host === "sellercentral-europe.amazon.com" || /\.amazon\.(co\.uk|de|fr|it|es|nl|se|pl|com\.tr|ae|sa|eg|in)$/.test(host)) return "EU";
  if (/\.amazon\.(co\.jp|com\.au|sg)$/.test(host)) return "FE";
  return "NA";
}

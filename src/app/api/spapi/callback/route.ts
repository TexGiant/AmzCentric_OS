import { NextResponse, type NextRequest } from "next/server";
import { getAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { encryptSecret } from "@/lib/crypto";
import { siteUrl } from "@/lib/env";
import { exchangeSpCode } from "@/lib/spapi/client";
import { takeSpState } from "@/lib/spapi/oauth";
import { isAdmin } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";

/** SP-API redirect URI: state + selling_partner_id + spapi_oauth_code → stored, encrypted refresh token. */
export async function GET(req: NextRequest) {
  const back = (q: Record<string, string>) => NextResponse.redirect(new URL(`/settings/seller-central?${new URLSearchParams(q)}`, req.url));
  const a = await getAccess();
  if (!a) return NextResponse.redirect(new URL("/login", req.url));
  if (!isAdmin(a)) return NextResponse.redirect(new URL("/dashboard", req.url));
  const sp = req.nextUrl.searchParams;
  const code = sp.get("spapi_oauth_code");
  const state = sp.get("state");
  const sellerId = sp.get("selling_partner_id");
  if (!code || !state || !sellerId || !/^[A-Z0-9]{8,20}$/.test(sellerId)) return back({ error: "Missing or invalid authorization details from Amazon." });
  const region = await takeSpState(state, a.userId);
  if (!region) return back({ error: "Authorization link expired. Please connect again." });
  try {
    const tokens = await exchangeSpCode(code, `${siteUrl()}/api/spapi/callback`);
    if (!tokens.refresh_token) throw new Error("Amazon did not return a refresh token");
    const db = createAdminClient();
    const { data: existing } = await db.from("sp_accounts").select("id, name").eq("selling_partner_id", sellerId).maybeSingle();
    const row = { selling_partner_id: sellerId, region, refresh_token: encryptSecret(tokens.refresh_token), connected_by: a.userId, last_error: null, name: existing?.name ?? `Seller ${sellerId.slice(-4)}` };
    const { error } = await db.from("sp_accounts").upsert(row, { onConflict: "selling_partner_id" });
    if (error) throw new Error(error.message);
    await audit({ action: "seller.connect", actor: a, target: sellerId, detail: { region } });
    return back({ connected: sellerId });
  } catch (e) {
    console.error("Seller Central connect failed", e);
    return back({ error: "Couldn't finish connecting Seller Central. Try again; if it keeps failing, check the SP-API app's redirect URI." });
  }
}

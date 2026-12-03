import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getAccess } from "@/lib/access";
import { isSellerCentralCallback, newSpState, regionOfSellerCentral } from "@/lib/spapi/oauth";
import { isAdmin } from "@/lib/rbac";

/*
 * SP-API "Log in URI": Amazon sends the seller here with amazon_callback_uri, amazon_state and
 * selling_partner_id. A signed-in admin is sent back to Amazon with a fresh state of ours.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const a = await getAccess();
  if (!a) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  if (!isAdmin(a)) return NextResponse.redirect(new URL("/dashboard", req.url));
  const cb = isSellerCentralCallback(sp.get("amazon_callback_uri"));
  const amazonState = sp.get("amazon_state");
  if (!cb || !amazonState) return NextResponse.redirect(new URL("/settings/seller-central?error=bad_callback", req.url));
  const state = await newSpState(a.userId, regionOfSellerCentral(cb.hostname), randomBytes(24).toString("base64url"));
  cb.searchParams.set("amazon_state", amazonState);
  cb.searchParams.set("state", state);
  if (sp.get("version") === "beta") cb.searchParams.set("version", "beta");
  return NextResponse.redirect(cb);
}

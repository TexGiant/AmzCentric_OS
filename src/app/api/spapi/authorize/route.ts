import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getAccess } from "@/lib/access";
import { isDemoMode, requireEnv } from "@/lib/env";
import { isRegionKey, newSpState } from "@/lib/spapi/oauth";
import { SP_REGIONS, spConfigured } from "@/lib/spapi/client";
import { isAdmin } from "@/lib/rbac";

/** Admins: start Seller Central authorization (website workflow) for a region. */
export async function GET(req: NextRequest) {
  const a = await getAccess();
  if (!a) return NextResponse.redirect(new URL("/login", req.url));
  if (!isAdmin(a)) return NextResponse.redirect(new URL("/dashboard", req.url));
  const back = (q: string) => NextResponse.redirect(new URL(`/settings/seller-central?${q}`, req.url));
  if (isDemoMode()) return back("error=demo");
  if (!spConfigured()) return back("error=not_configured");
  const region = req.nextUrl.searchParams.get("region") ?? "NA";
  if (!isRegionKey(region)) return NextResponse.json({ error: "Invalid region" }, { status: 400 });
  const state = await newSpState(a.userId, region, randomBytes(24).toString("base64url"));
  const url = new URL(`${SP_REGIONS[region].consent}/apps/authorize/consent`);
  url.searchParams.set("application_id", requireEnv("SPAPI_APP_ID"));
  url.searchParams.set("state", state);
  if (process.env.SPAPI_DRAFT_APP === "true") url.searchParams.set("version", "beta");
  return NextResponse.redirect(url);
}

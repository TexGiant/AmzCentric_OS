import { NextResponse } from "next/server";
import { deadlineFrom, isCronAuthorized } from "@/lib/cron";
import { spConfigured } from "@/lib/spapi/client";
import { pollSellerReports } from "@/lib/spapi/sync";

/** Every 30 minutes: download Seller Central reports that have finished and store them. */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!spConfigured()) return NextResponse.json({ ok: true, skipped: "SP-API app not configured" });
  try {
    return NextResponse.json(await pollSellerReports({ deadline: deadlineFrom(maxDuration) }));
  } catch (e) {
    console.error("seller central poll failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

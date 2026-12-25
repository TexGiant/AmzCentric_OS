import { NextResponse } from "next/server";
import { deadlineFrom, isCronAuthorized } from "@/lib/cron";
import { syncSales } from "@/lib/sales/sync";
import { spConfigured } from "@/lib/spapi/client";

/** Every 30 minutes: read total sales by day, hour and product from Seller Central. */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!spConfigured()) return NextResponse.json({ ok: true, skipped: "SP-API app not configured" });
  try {
    return NextResponse.json(await syncSales({ deadline: deadlineFrom(maxDuration) }));
  } catch (e) {
    console.error("total sales sync failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

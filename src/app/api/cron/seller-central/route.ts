import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { deadlineFrom, isCronAuthorized } from "@/lib/cron";
import { spConfigured } from "@/lib/spapi/client";
import { pollSellerReports, requestSellerReports } from "@/lib/spapi/sync";

/** Daily: queue each linked brand's Seller Central reports (stock by FC, reserved, shipments, search by shipping speed). */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!spConfigured()) return NextResponse.json({ ok: true, skipped: "SP-API app not configured" });
  try {
    const deadline = deadlineFrom(maxDuration);
    const requested = await requestSellerReports({ deadline });
    const polled = await pollSellerReports({ deadline });
    await audit({ action: "seller.reports", via: "system", target: "seller-central", detail: { requested: requested.requested, stored: polled.stored, errors: requested.errors.length + polled.errors.length } });
    return NextResponse.json({ requested, polled });
  } catch (e) {
    console.error("seller central cron failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

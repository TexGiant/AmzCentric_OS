import { NextResponse } from "next/server";
import { deadlineFrom, isCronAuthorized } from "@/lib/cron";
import { audit } from "@/lib/audit";
import { pollReports } from "@/lib/pipeline/reports";
import { syncProductInfo } from "@/lib/products/sync";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const deadline = deadlineFrom(maxDuration);
  const reports = await pollReports(deadline);
  // Names for products the reports just brought in. A problem here must not fail the reports run.
  const products = await syncProductInfo(deadline).catch((e) => {
    console.error("product info sync failed", e);
    return { error: "internal_error" };
  });
  if ("checked" in products && (products.checked || products.errors.length))
    await audit({ action: "products.sync", via: "system", target: "product-names", detail: { checked: products.checked, named: products.named, errors: products.errors.length } });
  return NextResponse.json({ ...reports, products });
}

import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { syncChangeHistory } from "@/lib/changes/sync";
import { deadlineFrom, isCronAuthorized } from "@/lib/cron";

/** Every 2 hours: pull Amazon Ads change history (SP + SB) for every enabled profile. */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const r = await syncChangeHistory({ deadline: deadlineFrom(maxDuration) });
    await audit({ action: "changes.sync", via: "system", target: "change-history", detail: { profiles: r.profiles, added: r.added, errors: r.errors.length } });
    return NextResponse.json(r);
  } catch (e) {
    console.error("change history cron failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

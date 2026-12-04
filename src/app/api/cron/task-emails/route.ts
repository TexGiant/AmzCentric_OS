import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron";
import { hourInTz, todayInTz } from "@/lib/dates";
import { hrStore } from "@/lib/hr/store";
import { retryPendingEmails, sendDigests } from "@/lib/tasks/notify";

/**
 * Every 15 minutes: retry task emails that didn't go out, and — from an hour before the office
 * day starts, on work days — send each person's morning digest (once a day each).
 */

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const retried = await retryPendingEmails();
    const policy = await hrStore().getPolicy();
    const today = todayInTz(policy.timezone);
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    const startHour = Number(policy.startTime.slice(0, 2));
    const digestTime = policy.workDays.includes(weekday) && hourInTz(policy.timezone) >= Math.max(0, startHour - 1);
    const digests = digestTime ? await sendDigests(today) : null;
    return NextResponse.json({ ok: true, retried, digests });
  } catch (e) {
    console.error("task emails cron failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

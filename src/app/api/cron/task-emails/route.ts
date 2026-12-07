import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron";
import { hourInTz, todayInTz } from "@/lib/dates";
import { hrStore } from "@/lib/hr/store";
import { retryPendingEmails, sendDigests } from "@/lib/tasks/notify";
import { sendMeetingReminders } from "@/lib/team/service";

/**
 * Every 15 minutes: retry task emails that didn't go out, and — from an hour before the office
 * day starts, on work days — send each person's morning digest (once a day each). Also posts
 * team meeting links in the team chat and emails them, shortly before each meeting.
 */

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    // Before migration 0014 there are no schedules to read; tasks emails still go out.
    const meetings = await sendMeetingReminders().catch((e: unknown) => {
      console.error("meeting reminders failed", e);
      return null;
    });
    const retried = await retryPendingEmails();
    const policy = await hrStore().getPolicy();
    const today = todayInTz(policy.timezone);
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    const startHour = Number(policy.startTime.slice(0, 2));
    const digestTime = policy.workDays.includes(weekday) && hourInTz(policy.timezone) >= Math.max(0, startHour - 1);
    const digests = digestTime ? await sendDigests(today) : null;
    return NextResponse.json({ ok: true, meetings, retried, digests });
  } catch (e) {
    console.error("task emails cron failed", e);
    return NextResponse.json({ ok: false, error: "internal_error" }, { status: 500 });
  }
}

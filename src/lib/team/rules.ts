/*
 * Team boards: who is on which board, when the team meeting is, the calendar invite and the
 * meeting emails. Pure (no server imports) so pages, the cron and tests share it.
 *
 * A board belongs to a manager: a brand manager, or anyone people report to (Settings → Team →
 * Reports to). Members are the manager and their direct reports. Admins can open every board.
 */

import { WEEKDAY_NAMES, localParts } from "@/lib/hr/policy";
import { button, displayName, esc, shell, type Person } from "@/lib/tasks/notify-rules";

export type BoardUser = { userId: string; email: string; roles: string[]; reportsTo: string | null };
export type Frequency = "daily" | "weekly";
export type Schedule = {
  teamId: string;
  title: string;
  link: string;
  frequency: Frequency;
  /** 0 = Sunday … 6 = Saturday (weekly only). */
  weekday: number | null;
  /** "HH:MM", office time. */
  timeLocal: string;
  timezone: string;
  durationMin: number;
  remindMin: number;
  enabled: boolean;
  lastRemindedOn: string | null;
  updatedBy: string | null;
  updatedAt: string;
};

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

// ── Boards ──────────────────────────────────────────────────────────────

/** Board owners: brand managers and anyone with direct reports. */
export function managers(users: BoardUser[]): BoardUser[] {
  const hasReports = new Set(users.map((u) => u.reportsTo).filter(Boolean));
  return users.filter((u) => u.roles.includes("brand_manager") || hasReports.has(u.userId));
}

/** The manager and their direct reports (manager first). */
export function membersOf(teamId: string, users: BoardUser[]): BoardUser[] {
  const lead = users.find((u) => u.userId === teamId);
  const reports = users.filter((u) => u.reportsTo === teamId && u.userId !== teamId && u.roles.length > 0).sort((a, b) => a.email.localeCompare(b.email));
  return lead ? [lead, ...reports] : reports;
}

/** Boards this person can open: their own (if they lead one), their manager's, and every board for admins. */
export function boardsFor(me: Pick<BoardUser, "userId" | "roles" | "reportsTo">, users: BoardUser[]): string[] {
  const leads = managers(users).map((u) => u.userId);
  if (me.roles.includes("admin")) return leads;
  return leads.filter((id) => id === me.userId || id === me.reportsTo);
}

export const canOpenBoard = (me: Pick<BoardUser, "userId" | "roles" | "reportsTo">, teamId: string, users: BoardUser[]) => boardsFor(me, users).includes(teamId);

/** The manager and admins set the meeting and paste transcripts. */
export const canManageBoard = (me: Pick<BoardUser, "userId" | "roles">, teamId: string) => me.roles.includes("admin") || me.userId === teamId;

export function teamName(teamId: string, users: BoardUser[], people: Person[] = []): string {
  const lead = users.find((u) => u.userId === teamId);
  return lead ? `${displayName(lead.email, people)}'s team` : "Team";
}

/** Meeting links must be a plain https URL (Google Meet, Zoom, Teams…). */
export function cleanLink(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && u.hostname.includes(".") && !u.username && !u.password && raw.length <= 500 ? u.toString() : null;
  } catch {
    return null;
  }
}

// ── Time ────────────────────────────────────────────────────────────────

/** "14:30" → "2:30 PM". */
export function time12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Office-local date + time → the UTC instant. */
export function zonedToUtc(ymd: string, hhmm: string, tz: string): Date {
  const guess = Date.parse(`${ymd}T${hhmm}:00Z`);
  const offset = (t: number) => {
    const p = localParts(new Date(t), tz);
    return Date.parse(`${p.date}T${p.time}:00Z`) - Math.floor(t / 60_000) * 60_000;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

const addDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();

/** Days the meeting happens on: the weekday, or the office work days for a daily meeting. */
export function meetingDays(s: Pick<Schedule, "frequency" | "weekday">, workDays: number[]): number[] {
  if (s.frequency === "weekly") return s.weekday == null ? [] : [s.weekday];
  return workDays.length ? [...workDays].sort() : [1, 2, 3, 4, 5];
}

/** The next meeting that hasn't ended yet (today's counts until it's over). */
export function nextMeeting(s: Schedule, now: Date, workDays: number[]): { date: string; start: Date } | null {
  if (!s.enabled) return null;
  const days = meetingDays(s, workDays);
  const today = localParts(now, s.timezone).date;
  for (let i = 0; i <= 7; i++) {
    const date = addDay(today, i);
    if (!days.includes(weekdayOf(date))) continue;
    const start = zonedToUtc(date, s.timeLocal, s.timezone);
    if (start.getTime() + s.durationMin * 60_000 > now.getTime()) return { date, start };
  }
  return null;
}

/**
 * Should the reminder go out now? From `remindMin` before the start until 10 minutes after it,
 * once per meeting day.
 */
export function reminderDue(s: Schedule, now: Date, workDays: number[]): { date: string; start: Date } | null {
  const n = nextMeeting(s, now, workDays);
  if (!n || s.lastRemindedOn === n.date) return null;
  const ms = n.start.getTime() - now.getTime();
  return ms <= s.remindMin * 60_000 && ms > -10 * 60_000 ? n : null;
}

function dayList(days: number[]): string {
  const d = [...days].sort();
  const contiguous = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  return contiguous ? `${WEEKDAY_NAMES[d[0]]}–${WEEKDAY_NAMES[d[d.length - 1]]}` : d.map((x) => WEEKDAY_NAMES[x]).join(", ");
}

const FULL_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Every Saturday at 11:00 AM" / "Every work day (Mon–Fri) at 10:00 AM". */
export function scheduleLabel(s: Pick<Schedule, "frequency" | "weekday" | "timeLocal">, workDays: number[]): string {
  const at = time12(s.timeLocal);
  if (s.frequency === "weekly") return `Every ${FULL_DAYS[s.weekday ?? 6]} at ${at}`;
  return `Every work day (${dayList(meetingDays(s, workDays))}) at ${at}`;
}

/** "Sat, Dec 12 · 11:00 AM". */
export function occurrenceLabel(date: string, hhmm: string): string {
  const d = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  return `${d} · ${time12(hhmm)}`;
}

// ── Calendar invite (.ics) ───────────────────────────────────────────────

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 octets continue on the next line after a space (RFC 5545). */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest, "utf8") > 75) {
    let cut = 74;
    while (Buffer.byteLength(rest.slice(0, cut), "utf8") > 74) cut--;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

const ICS_DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** A repeating calendar event for the team meeting, starting at its next occurrence. */
export function meetingIcs(o: { s: Schedule; teamName: string; firstDate: string; boardUrl: string; workDays: number[]; now: Date }): string {
  const { s } = o;
  const stamp = o.now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const local = `${o.firstDate.replace(/-/g, "")}T${s.timeLocal.replace(":", "")}00`;
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//AmzCentric OS//Team meetings//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:team-meeting-${s.teamId}@amzcentric-os`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${Math.floor(Date.parse(s.updatedAt) / 1000) || 0}`,
    `DTSTART;TZID=${s.timezone}:${local}`,
    `DURATION:PT${s.durationMin}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${meetingDays(s, o.workDays).map((d) => ICS_DAYS[d]).join(",")}`,
    `SUMMARY:${icsText(`${s.title} · ${o.teamName}`)}`,
    `LOCATION:${icsText(s.link)}`,
    `URL:${s.link}`,
    `DESCRIPTION:${icsText(`Join: ${s.link}\nTeam board: ${o.boardUrl}`)}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsText(s.title)}`,
    `TRIGGER:-PT${s.remindMin}M`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

// ── Emails ──────────────────────────────────────────────────────────────

type Mail = { subject: string; html: string; text: string };
const teamFooter = (team: string) => `You get this because you're on ${esc(team)} in AmzCentric OS.`;

export function inviteEmail(o: { site: string; teamId: string; teamName: string; s: Schedule; label: string; firstLabel: string; setBy: string }): Mail {
  const board = `${o.site}/team/${o.teamId}`;
  const subject = `${o.s.title}: ${o.label}`;
  const inner = `<p style="margin:0;font-size:14px;line-height:1.5">${esc(o.setBy)} set up the ${esc(o.teamName)} meeting. It's in the attached calendar invite, and the link is posted on your team board before each meeting.</p>
<p style="margin:14px 0 0;font-size:14px"><b>${esc(o.label)}</b><br><span style="color:#6b7280;font-size:13px">First one: ${esc(o.firstLabel)} (${esc(o.s.timezone)}) · ${o.s.durationMin} min</span></p>
${button(o.s.link, "Join the meeting")}
<p style="margin:16px 0 0;font-size:13px"><a href="${esc(board)}" style="color:#000f22">Open the team board</a></p>`;
  const text = `${o.setBy} set up the ${o.teamName} meeting.\n${o.label}\nFirst one: ${o.firstLabel} (${o.s.timezone})\n\nJoin: ${o.s.link}\nTeam board: ${board}`;
  return { subject, html: shell(o.site, esc(subject), inner, teamFooter(o.teamName)), text };
}

export function reminderEmail(o: { site: string; teamId: string; teamName: string; s: Schedule; startLabel: string }): Mail {
  const board = `${o.site}/team/${o.teamId}`;
  const subject = `${o.s.title} starts at ${o.startLabel}`;
  const inner = `<p style="margin:0;font-size:14px;line-height:1.5">${esc(o.teamName)} meets at <b>${esc(o.startLabel)}</b> (${esc(o.s.timezone)}).</p>
${button(o.s.link, "Join the meeting")}
<p style="margin:16px 0 0;font-size:13px;color:#6b7280">Recording with MeetGeek? Paste the transcript on the <a href="${esc(board)}" style="color:#000f22">team board</a> afterwards and the tasks are created for you.</p>`;
  const text = `${o.teamName} meets at ${o.startLabel} (${o.s.timezone}).\n\nJoin: ${o.s.link}\nTeam board: ${board}`;
  return { subject, html: shell(o.site, esc(subject), inner, teamFooter(o.teamName)), text };
}

// ── Transcript → tasks ───────────────────────────────────────────────────

export type RawTeamTask = {
  brand: string | null;
  title: string;
  detail: string | null;
  owner_email: string | null;
  due_date: string | null;
  priority: "high" | "medium" | "low";
};
export type ResolvedTask = { brandSlug: string; title: string; detail: string | null; ownerEmail: string | null; ownerName: string | null; dueDate: string | null; priority: "high" | "medium" | "low" };

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Claude's tasks → tasks we can file. The brand must be one of the team's brands (by slug or
 * name); the owner must be a team member who can see that brand, otherwise the task stays
 * unassigned. Tasks with no brand can't be filed and come back in `unfiled`.
 */
export function resolveTeamTasks(
  raw: RawTeamTask[],
  brands: Array<{ slug: string; name: string }>,
  canOwn: (email: string, brand: string) => boolean,
): { tasks: ResolvedTask[]; unfiled: string[] } {
  const tasks: ResolvedTask[] = [];
  const unfiled: string[] = [];
  for (const t of raw) {
    const title = t.title?.trim().slice(0, 300);
    if (!title) continue;
    const key = lc(t.brand);
    const brand = brands.find((b) => lc(b.slug) === key || lc(b.name) === key);
    if (!brand) {
      unfiled.push(title);
      continue;
    }
    const email = lc(t.owner_email) || null;
    const own = email && canOwn(email, brand.slug) ? email : null;
    tasks.push({
      brandSlug: brand.slug,
      title,
      detail: t.detail?.trim() || null,
      ownerEmail: own,
      ownerName: own ? null : t.owner_email?.trim() || null,
      dueDate: t.due_date && YMD.test(t.due_date) && !Number.isNaN(Date.parse(t.due_date)) ? t.due_date : null,
      priority: ["high", "medium", "low"].includes(t.priority) ? t.priority : "medium",
    });
  }
  return { tasks, unfiled };
}

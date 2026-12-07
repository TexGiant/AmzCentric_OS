import "server-only";
import { isDemoMode, siteUrl } from "@/lib/env";
import { hrStore } from "@/lib/hr/store";
import type { Access } from "@/lib/rbac";
import { emailConfigured, sendEmail } from "@/lib/notify/email";
import { collabStore } from "@/lib/tasks/collab";
import { displayName, parseMentions, type Person } from "@/lib/tasks/notify-rules";
import {
  boardsFor,
  canManageBoard,
  canOpenBoard,
  inviteEmail,
  meetingIcs,
  membersOf,
  nextMeeting,
  occurrenceLabel,
  reminderDue,
  reminderEmail,
  scheduleLabel,
  teamName,
  time12,
  type BoardUser,
  type Schedule,
} from "@/lib/team/rules";
import { teamStore, type TeamMessage } from "@/lib/team/store";

/*
 * Team board actions shared by pages, server actions, the API and the cron: who's on the board,
 * posting to the chat (with @mentions), the meeting invite and the meeting reminders.
 * Notification and email failures are logged, never thrown, so the chat keeps working.
 */

export type Board = {
  teamId: string;
  name: string;
  members: BoardUser[];
  /** Everyone with names (for showing names and @mentions). */
  people: Person[];
  canManage: boolean;
};

const me = (a: Access): Pick<BoardUser, "userId" | "roles" | "reportsTo"> => ({ userId: a.userId, roles: a.roles, reportsTo: a.reportsTo });

/** The board, if this person may open it; null otherwise (show a 404). */
export async function loadBoard(a: Access, teamId: string): Promise<Board | null> {
  const [users, people] = await Promise.all([teamStore().users(), collabStore().everyone()]);
  if (!canOpenBoard(me(a), teamId, users)) return null;
  return { teamId, name: teamName(teamId, users, people), members: membersOf(teamId, users), people, canManage: canManageBoard(me(a), teamId) };
}

/** Boards this person can open, with names (for the board switcher and /team). */
export async function myBoards(a: Access): Promise<Array<{ teamId: string; name: string; size: number }>> {
  const [users, people] = await Promise.all([teamStore().users(), collabStore().everyone()]);
  return boardsFor(me(a), users)
    .map((id) => ({ teamId: id, name: teamName(id, users, people), size: membersOf(id, users).length }))
    .sort((x, y) => (x.teamId === a.userId ? -1 : y.teamId === a.userId ? 1 : x.name.localeCompare(y.name)));
}

/** Post to the chat; @mentioned members get a bell notification. */
export async function postMessage(board: Board, author: string, body: string): Promise<TeamMessage> {
  const memberPeople = board.people.filter((p) => board.members.some((m) => m.email === p.email.toLowerCase()));
  const mentions = parseMentions(body, memberPeople).filter((e) => e !== author.toLowerCase());
  const msg = await teamStore().addMessage({ teamId: board.teamId, author, kind: "message", body, mentions, meta: {} });
  if (mentions.length) {
    const who = displayName(author, board.people);
    try {
      await collabStore().addNotifications(
        mentions.map((m) => ({
          recipient: m,
          kind: "team_mention" as const,
          taskId: null,
          brandSlug: null,
          actor: author.toLowerCase(),
          title: `${who} mentioned you in ${board.name}`,
          body: body.slice(0, 500),
          link: `/team/${board.teamId}`,
          emailStatus: "skipped" as const,
        })),
      );
    } catch (e) {
      console.error("team mention notifications failed", board.teamId, e);
    }
  }
  return msg;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** After the meeting is set or changed: a note in the chat and a calendar invite to every member. */
export async function announceSchedule(board: Board, s: Schedule, actor: string): Promise<{ emailed: number }> {
  const { workDays } = await hrStore().getPolicy();
  const label = scheduleLabel(s, workDays);
  const next = nextMeeting(s, new Date(), workDays);
  const who = displayName(actor, board.people);
  const willEmail = !isDemoMode() && emailConfigured();
  await teamStore().addMessage({
    teamId: board.teamId,
    author: null,
    kind: "system",
    body: `${who} set the team meeting: ${label} (${s.timezone}).${willEmail ? " Calendar invites are on their way by email." : ""}`,
    mentions: [],
    meta: { link: s.link },
  });
  if (!next || !willEmail) return { emailed: 0 };
  const ics = meetingIcs({ s, teamName: board.name, firstDate: next.date, boardUrl: `${siteUrl()}/team/${board.teamId}`, workDays, now: new Date() });
  const mail = inviteEmail({ site: siteUrl(), teamId: board.teamId, teamName: board.name, s, label, firstLabel: occurrenceLabel(next.date, s.timeLocal), setBy: who });
  let emailed = 0;
  for (const m of board.members) {
    try {
      await sendEmail({ to: m.email, ...mail, attachments: [{ filename: "team-meeting.ics", content: b64(ics), contentType: "text/calendar; method=PUBLISH" }] });
      emailed++;
    } catch (e) {
      console.error("meeting invite email failed", board.teamId, e);
    }
  }
  return { emailed };
}

/**
 * Cron, every 15 minutes: for each team whose meeting starts within its reminder window, post the
 * link in the chat, ring everyone's bell and email it (people who turned instant emails off only
 * get the chat and the bell). Once per meeting day.
 */
export async function sendMeetingReminders(now = new Date()): Promise<{ reminded: number; emailed: number; failed: number }> {
  const out = { reminded: 0, emailed: 0, failed: 0 };
  const store = teamStore();
  const [schedules, policy] = await Promise.all([store.schedules(), hrStore().getPolicy()]);
  if (!schedules.length) return out;
  const [users, people] = await Promise.all([store.users(), collabStore().everyone()]);
  for (const s of schedules) {
    try {
      const due = reminderDue(s, now, policy.workDays);
      if (!due || !(await store.claimReminder(s.teamId, due.date))) continue;
      const members = membersOf(s.teamId, users);
      const name = teamName(s.teamId, users, people);
      const startLabel = time12(s.timeLocal);
      await store.addMessage({
        teamId: s.teamId,
        author: null,
        kind: "meeting",
        body: `${s.title} starts at ${startLabel}. Join here: ${s.link}`,
        mentions: [],
        meta: { link: s.link, date: due.date, start: due.start.toISOString() },
      });
      await collabStore().addNotifications(
        members.map((m) => ({
          recipient: m.email,
          kind: "team_meeting" as const,
          taskId: null,
          brandSlug: null,
          actor: null,
          title: `${s.title} starts at ${startLabel}`,
          body: s.link,
          link: `/team/${s.teamId}`,
          emailStatus: "skipped" as const,
        })),
      );
      out.reminded++;
      if (isDemoMode() || !emailConfigured()) continue;
      const mail = reminderEmail({ site: siteUrl(), teamId: s.teamId, teamName: name, s, startLabel });
      for (const m of members) {
        try {
          if (!(await collabStore().getPrefs(m.email)).instantEmail) continue;
          await sendEmail({ to: m.email, ...mail });
          out.emailed++;
        } catch (e) {
          console.error("meeting reminder email failed", s.teamId, e);
          out.failed++;
        }
      }
    } catch (e) {
      console.error("meeting reminder failed", s.teamId, e);
      out.failed++;
    }
  }
  return out;
}

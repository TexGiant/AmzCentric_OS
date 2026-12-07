"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { hrStore } from "@/lib/hr/store";
import { emailConfigured } from "@/lib/notify/email";
import { MAX_NOTES_CHARS } from "@/lib/meetings/analyze";
import { analyzeTranscript } from "@/lib/team/analyze";
import { cleanLink } from "@/lib/team/rules";
import { announceSchedule, loadBoard } from "@/lib/team/service";
import { teamStore } from "@/lib/team/store";

export type TeamFormState = { ok?: boolean; error?: string; message?: string; at?: number };

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const NO = { error: "You don't have access to do that." };
const ID = /^[0-9a-z-]{1,64}$/i;

/** The board, if this person manages it (its manager, or an admin). */
async function managedBoard(teamId: string) {
  const a = await requireAccess();
  if (!ID.test(teamId)) return { a, board: null };
  const board = await loadBoard(a, teamId);
  return { a, board: board?.canManage ? board : null };
}

/** Set or change the team's recurring meeting, then send everyone the calendar invite. */
export async function saveTeamMeeting(_: TeamFormState, form: FormData): Promise<TeamFormState> {
  const { a, board } = await managedBoard(str(form, "team_id"));
  if (!board) return NO;
  const link = cleanLink(str(form, "link"));
  if (!link) return { error: "Paste the full meeting link, starting with https:// (Google Meet, Zoom or Teams)." };
  const frequency = str(form, "frequency") === "daily" ? "daily" : "weekly";
  const weekday = Number(str(form, "weekday"));
  if (frequency === "weekly" && !(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) return { error: "Pick a day." };
  const time = str(form, "time");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "Pick a time." };
  const duration = Number(str(form, "duration") || 60);
  const remind = Number(str(form, "remind") || 30);
  if (![15, 30, 45, 60, 90, 120].includes(duration)) return { error: "Pick a length." };
  if (![15, 30, 60, 120].includes(remind)) return { error: "Pick when to send the reminder." };
  const { timezone } = await hrStore().getPolicy();
  try {
    const s = await teamStore().saveSchedule({
      teamId: board.teamId,
      title: (str(form, "title") || "Team meeting").slice(0, 80),
      link,
      frequency,
      weekday: frequency === "weekly" ? weekday : null,
      timeLocal: time,
      timezone,
      durationMin: duration,
      remindMin: remind,
      enabled: true,
      updatedBy: a.email,
    });
    await audit({ action: "team.meeting.save", actor: a, target: board.teamId, detail: { frequency, weekday: s.weekday, time, duration, remind } });
    after(() => announceSchedule(board, s, a.email).catch((e) => console.error("announce meeting failed", board.teamId, e)));
  } catch (e) {
    console.error("save team meeting failed", board.teamId, e);
    return { error: "Could not save. Has the database update (migration 0014) been run?" };
  }
  revalidatePath(`/team/${board.teamId}`);
  return { ok: true, message: emailConfigured() ? "Saved. Everyone gets the calendar invite by email." : "Saved. (Email isn't set up yet, so no calendar invites went out.)", at: Date.now() };
}

export async function removeTeamMeeting(_: TeamFormState, form: FormData): Promise<TeamFormState> {
  const { a, board } = await managedBoard(str(form, "team_id"));
  if (!board) return NO;
  try {
    await teamStore().deleteSchedule(board.teamId);
    await teamStore().addMessage({ teamId: board.teamId, author: null, kind: "system", body: "The recurring team meeting was removed. No more reminders will be sent.", mentions: [], meta: {} });
    await audit({ action: "team.meeting.remove", actor: a, target: board.teamId });
  } catch (e) {
    console.error("remove team meeting failed", board.teamId, e);
    return { error: "Could not remove it. Try again." };
  }
  revalidatePath(`/team/${board.teamId}`);
  return { ok: true, message: "Removed.", at: Date.now() };
}

/** A meeting transcript (e.g. copied from MeetGeek): Claude writes the summary and the tasks. */
export async function addTeamTranscript(_: TeamFormState, form: FormData): Promise<TeamFormState> {
  const { a, board } = await managedBoard(str(form, "team_id"));
  if (!board) return NO;
  const notes = str(form, "notes");
  const date = str(form, "meeting_date");
  if (!notes) return { error: "Paste the transcript first." };
  if (notes.length > MAX_NOTES_CHARS) return { error: "That transcript is too long. Paste it in two parts." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: "Pick the meeting date." };
  try {
    const t = await teamStore().createTranscript({ teamId: board.teamId, title: (str(form, "title") || "Team meeting").slice(0, 200), meetingDate: date, notes, createdBy: a.email });
    await audit({ action: "team.transcript.add", actor: a, target: board.teamId, detail: { transcript: t.id, chars: notes.length } });
    after(() => analyzeTranscript(t.id));
  } catch (e) {
    console.error("add team transcript failed", board.teamId, e);
    return { error: "Could not save the transcript. Has the database update (migration 0014) been run?" };
  }
  revalidatePath(`/team/${board.teamId}`);
  return { ok: true, message: "Saved. Claude is reading it; the summary and tasks appear in the chat in a minute.", at: Date.now() };
}

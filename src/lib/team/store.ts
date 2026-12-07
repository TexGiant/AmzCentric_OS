import "server-only";
import { randomUUID } from "node:crypto";
import { DEMO_USERS } from "@/lib/demo-users";
import { isDemoMode } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BoardUser, Schedule } from "@/lib/team/rules";

/*
 * Team boards: chat messages, the team meeting schedule and pasted transcripts. Service role:
 * every caller checks the person is on the board (rules.canOpenBoard / canManageBoard) first.
 * Demo mode keeps everything in memory, with a little sample chat on Sara's board.
 */

export type MessageKind = "message" | "meeting" | "summary" | "system";
export type TeamMessage = {
  id: string;
  teamId: string;
  author: string | null;
  kind: MessageKind;
  body: string;
  mentions: string[];
  meta: Record<string, unknown>;
  createdAt: string;
};
export type TranscriptStatus = "pending" | "processing" | "done" | "failed" | "skipped";
export type Transcript = {
  id: string;
  teamId: string;
  title: string;
  meetingDate: string;
  notes: string;
  status: TranscriptStatus;
  summary: string | null;
  taskIds: string[];
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  analyzedAt: string | null;
};
export type NewSchedule = Omit<Schedule, "lastRemindedOn" | "updatedAt">;

export interface TeamStore {
  /** Everyone with a sign-in: id, email, roles, who they report to. */
  users(): Promise<BoardUser[]>;
  /** Oldest first. `after`: only newer than this timestamp (polling); otherwise the latest `limit`. */
  messages(teamId: string, o?: { after?: string; limit?: number }): Promise<TeamMessage[]>;
  addMessage(m: Omit<TeamMessage, "id" | "createdAt">): Promise<TeamMessage>;
  getSchedule(teamId: string): Promise<Schedule | null>;
  saveSchedule(s: NewSchedule): Promise<Schedule>;
  deleteSchedule(teamId: string): Promise<void>;
  schedules(): Promise<Schedule[]>;
  /** Claims the reminder for that day; false when another run already sent it. */
  claimReminder(teamId: string, date: string): Promise<boolean>;
  listTranscripts(teamId: string, limit?: number): Promise<Transcript[]>;
  getTranscript(id: string): Promise<Transcript | null>;
  createTranscript(t: Pick<Transcript, "teamId" | "title" | "meetingDate" | "notes" | "createdBy">): Promise<Transcript>;
  updateTranscript(id: string, patch: Partial<Pick<Transcript, "status" | "summary" | "taskIds" | "error" | "analyzedAt">>): Promise<void>;
}

const lc = (s: string) => s.trim().toLowerCase();

// ── Supabase ───────────────────────────────────────────────────────────

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

type MRow = { id: string; team_id: string; author_email: string | null; kind: MessageKind; body: string; mentions: string[] | null; meta: Record<string, unknown> | null; created_at: string };
const toM = (r: MRow): TeamMessage => ({ id: r.id, teamId: r.team_id, author: r.author_email, kind: r.kind, body: r.body, mentions: r.mentions ?? [], meta: r.meta ?? {}, createdAt: r.created_at });

type SRow = {
  team_id: string;
  title: string;
  link: string;
  frequency: Schedule["frequency"];
  weekday: number | null;
  time_local: string;
  timezone: string;
  duration_min: number;
  remind_min: number;
  enabled: boolean;
  last_reminded_on: string | null;
  updated_by: string | null;
  updated_at: string;
};
const toS = (r: SRow): Schedule => ({
  teamId: r.team_id,
  title: r.title,
  link: r.link,
  frequency: r.frequency,
  weekday: r.weekday,
  timeLocal: r.time_local,
  timezone: r.timezone,
  durationMin: r.duration_min,
  remindMin: r.remind_min,
  enabled: r.enabled,
  lastRemindedOn: r.last_reminded_on,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

type TRow = {
  id: string;
  team_id: string;
  title: string;
  meeting_date: string;
  notes: string;
  status: TranscriptStatus;
  summary: string | null;
  task_ids: string[] | null;
  error: string | null;
  created_by: string | null;
  created_at: string;
  analyzed_at: string | null;
};
const toT = (r: TRow): Transcript => ({
  id: r.id,
  teamId: r.team_id,
  title: r.title,
  meetingDate: r.meeting_date,
  notes: r.notes,
  status: r.status,
  summary: r.summary,
  taskIds: r.task_ids ?? [],
  error: r.error,
  createdBy: r.created_by,
  createdAt: r.created_at,
  analyzedAt: r.analyzed_at,
});

const supabaseStore: TeamStore = {
  async users() {
    const db = createAdminClient();
    const [users, roles] = await Promise.all([db.from("app_users").select("user_id, email, reports_to"), db.from("user_roles").select("user_id, role")]);
    const byUser = new Map<string, string[]>();
    for (const r of check(roles) as Array<{ user_id: string; role: string }>) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.role]);
    return (check(users) as Array<{ user_id: string; email: string; reports_to: string | null }>).map((u) => ({
      userId: u.user_id,
      email: lc(u.email),
      roles: byUser.get(u.user_id) ?? [],
      reportsTo: u.reports_to,
    }));
  },
  async messages(teamId, o = {}) {
    const limit = Math.min(o.limit ?? 100, 200);
    let q = createAdminClient().from("team_messages").select("*").eq("team_id", teamId);
    if (o.after) q = q.gt("created_at", o.after);
    const rows = check(await q.order("created_at", { ascending: false }).limit(limit)) as MRow[];
    return rows.map(toM).reverse();
  },
  async addMessage(m) {
    const r = check(
      await createAdminClient()
        .from("team_messages")
        .insert({ team_id: m.teamId, author_email: m.author ? lc(m.author) : null, kind: m.kind, body: m.body, mentions: m.mentions, meta: m.meta })
        .select("*")
        .single(),
    ) as MRow;
    return toM(r);
  },
  async getSchedule(teamId) {
    const { data, error } = await createAdminClient().from("team_meeting_schedules").select("*").eq("team_id", teamId).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toS(data as SRow) : null;
  },
  async saveSchedule(s) {
    const r = check(
      await createAdminClient()
        .from("team_meeting_schedules")
        .upsert({
          team_id: s.teamId,
          title: s.title,
          link: s.link,
          frequency: s.frequency,
          weekday: s.weekday,
          time_local: s.timeLocal,
          timezone: s.timezone,
          duration_min: s.durationMin,
          remind_min: s.remindMin,
          enabled: s.enabled,
          updated_by: s.updatedBy,
          updated_at: new Date().toISOString(),
        })
        .select("*")
        .single(),
    ) as SRow;
    return toS(r);
  },
  async deleteSchedule(teamId) {
    check(await createAdminClient().from("team_meeting_schedules").delete().eq("team_id", teamId));
  },
  async schedules() {
    return ((check(await createAdminClient().from("team_meeting_schedules").select("*").eq("enabled", true)) ?? []) as SRow[]).map(toS);
  },
  async claimReminder(teamId, date) {
    // Only one cron run wins: the update matches only while the day isn't claimed yet.
    const { data, error } = await createAdminClient()
      .from("team_meeting_schedules")
      .update({ last_reminded_on: date })
      .eq("team_id", teamId)
      .or(`last_reminded_on.is.null,last_reminded_on.neq.${date}`)
      .select("team_id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  },
  async listTranscripts(teamId, limit = 10) {
    return ((check(await createAdminClient().from("team_transcripts").select("*").eq("team_id", teamId).order("created_at", { ascending: false }).limit(limit)) ?? []) as TRow[]).map(toT);
  },
  async getTranscript(id) {
    const { data, error } = await createAdminClient().from("team_transcripts").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toT(data as TRow) : null;
  },
  async createTranscript(t) {
    const r = check(
      await createAdminClient()
        .from("team_transcripts")
        .insert({ team_id: t.teamId, title: t.title, meeting_date: t.meetingDate, notes: t.notes, created_by: t.createdBy })
        .select("*")
        .single(),
    ) as TRow;
    return toT(r);
  },
  async updateTranscript(id, p) {
    const row: Record<string, unknown> = {};
    if (p.status !== undefined) row.status = p.status;
    if (p.summary !== undefined) row.summary = p.summary;
    if (p.taskIds !== undefined) row.task_ids = p.taskIds;
    if (p.error !== undefined) row.error = p.error;
    if (p.analyzedAt !== undefined) row.analyzed_at = p.analyzedAt;
    check(await createAdminClient().from("team_transcripts").update(row).eq("id", id));
  },
};

// ── Demo ────────────────────────────────────────────────────────────────

type Mem = { messages: TeamMessage[]; schedules: Map<string, Schedule>; transcripts: Transcript[] };
const g = globalThis as unknown as { __amzTeam?: Mem };

function seed(): Mem {
  const at = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString();
  const msg = (author: string, body: string, minsAgo: number, mentions: string[] = []): TeamMessage => ({
    id: randomUUID(),
    teamId: "demo-bm",
    author,
    kind: "message",
    body,
    mentions,
    meta: {},
    createdAt: at(minsAgo),
  });
  return {
    messages: [
      msg("sara@amzcentric.com", "Morning team. Gift set ACOS is still above target, let's look at it together on Saturday.", 180),
      msg("ali@amzcentric.com", "Broad match bids are down 15% since Tuesday. I'll bring the before/after numbers.", 150),
      msg("nina@amzcentric.com", "New A+ content for Lumen Labs is live. @sara can you check the comparison chart?", 95, ["sara@amzcentric.com"]),
      msg("sara@amzcentric.com", "Looks good, thanks Nina.", 60),
    ],
    schedules: new Map([
      [
        "demo-bm",
        {
          teamId: "demo-bm",
          title: "Team meeting",
          link: "https://meet.google.com/abc-defg-hij",
          frequency: "weekly",
          weekday: 6,
          timeLocal: "11:00",
          timezone: "Asia/Karachi",
          durationMin: 60,
          remindMin: 30,
          enabled: true,
          lastRemindedOn: null,
          updatedBy: "sara@amzcentric.com",
          updatedAt: at(600),
        },
      ],
    ]),
    transcripts: [],
  };
}
const mem = (): Mem => (g.__amzTeam ??= seed());

const demoStore: TeamStore = {
  async users() {
    return DEMO_USERS.map((u) => ({ userId: u.userId, email: u.email, roles: [...u.roles], reportsTo: u.reportsTo }));
  },
  async messages(teamId, o = {}) {
    const list = mem().messages.filter((m) => m.teamId === teamId && (!o.after || m.createdAt > o.after));
    return list.slice(-(o.limit ?? 100));
  },
  async addMessage(m) {
    const row = { ...m, author: m.author ? lc(m.author) : null, id: randomUUID(), createdAt: new Date().toISOString() };
    mem().messages.push(row);
    return row;
  },
  async getSchedule(teamId) {
    return mem().schedules.get(teamId) ?? null;
  },
  async saveSchedule(s) {
    const prev = mem().schedules.get(s.teamId);
    const row: Schedule = { ...s, lastRemindedOn: prev?.lastRemindedOn ?? null, updatedAt: new Date().toISOString() };
    mem().schedules.set(s.teamId, row);
    return row;
  },
  async deleteSchedule(teamId) {
    mem().schedules.delete(teamId);
  },
  async schedules() {
    return [...mem().schedules.values()].filter((s) => s.enabled);
  },
  async claimReminder(teamId, date) {
    const s = mem().schedules.get(teamId);
    if (!s || s.lastRemindedOn === date) return false;
    s.lastRemindedOn = date;
    return true;
  },
  async listTranscripts(teamId, limit = 10) {
    return mem()
      .transcripts.filter((t) => t.teamId === teamId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  },
  async getTranscript(id) {
    return mem().transcripts.find((t) => t.id === id) ?? null;
  },
  async createTranscript(t) {
    const row: Transcript = { ...t, id: randomUUID(), status: "pending", summary: null, taskIds: [], error: null, createdAt: new Date().toISOString(), analyzedAt: null };
    mem().transcripts.push(row);
    return row;
  },
  async updateTranscript(id, p) {
    const t = mem().transcripts.find((x) => x.id === id);
    if (t) Object.assign(t, p);
  },
};

export function teamStore(): TeamStore {
  return isDemoMode() ? demoStore : supabaseStore;
}

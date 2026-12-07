import "server-only";
import { randomUUID } from "node:crypto";
import { DEMO_USERS } from "@/lib/demo-users";
import { isDemoMode } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { NotifyKind, Person } from "@/lib/tasks/notify-rules";

/*
 * Task comments, activity, notifications and email preferences. Service role: every caller
 * checks the person can see the task (or is reading their own notifications) first.
 * Demo mode keeps everything in memory.
 */

export type TaskComment = { id: string; taskId: string; author: string; body: string; mentions: string[]; createdAt: string };
export type EventKind = "created" | "assigned" | "status" | "due" | "priority" | "edited";
export type TaskEvent = { id: string; taskId: string; actor: string | null; kind: EventKind; detail: Record<string, string | null>; createdAt: string };
/** Team board notifications (no task): an @mention in the chat, a meeting starting soon. */
export type TeamNotifyKind = "team_mention" | "team_meeting";
export type Notification = {
  id: string;
  recipient: string;
  kind: NotifyKind | TeamNotifyKind;
  taskId: string | null;
  brandSlug: string | null;
  actor: string | null;
  title: string;
  body: string | null;
  createdAt: string;
  readAt: string | null;
  emailStatus: "pending" | "sent" | "skipped" | "failed";
  /** Where the bell takes you, for notifications that aren't about a task (migration 0014). */
  link: string | null;
};
export type NewNotification = Pick<Notification, "recipient" | "kind" | "taskId" | "brandSlug" | "actor" | "title" | "body"> & {
  link?: string | null;
  /** "skipped" for in-app-only notifications, so the email retry leaves them alone. */
  emailStatus?: "pending" | "skipped";
};
export type Prefs = { instantEmail: boolean; dailyDigest: boolean; lastDigestOn: string | null };
export const DEFAULT_PREFS: Prefs = { instantEmail: true, dailyDigest: true, lastDigestOn: null };

export interface CollabStore {
  listComments(taskId: string): Promise<TaskComment[]>;
  addComment(c: Omit<TaskComment, "id" | "createdAt">): Promise<TaskComment>;
  commentCounts(taskIds: string[]): Promise<Map<string, number>>;
  listEvents(taskId: string): Promise<TaskEvent[]>;
  addEvent(e: Omit<TaskEvent, "id" | "createdAt">): Promise<void>;
  addNotifications(rows: NewNotification[]): Promise<Notification[]>;
  listNotifications(email: string, limit?: number): Promise<Notification[]>;
  unreadCount(email: string): Promise<number>;
  markRead(email: string, ids: string[] | "all"): Promise<void>;
  /** Notifications whose email hasn't gone out (or failed), oldest first. */
  pendingEmails(limit: number, olderThanMs?: number): Promise<Notification[]>;
  setEmailStatus(id: string, status: Notification["emailStatus"], error?: string | null): Promise<void>;
  getPrefs(email: string): Promise<Prefs>;
  setPrefs(email: string, p: Pick<Prefs, "instantEmail" | "dailyDigest">): Promise<void>;
  markDigest(email: string, date: string): Promise<void>;
  /** People who can see the brand (admins + people assigned to it), with their roles. */
  people(brand: string): Promise<Person[]>;
  /** Everyone on the team with roles (for the digest). */
  everyone(): Promise<Person[]>;
  /** people() for several brands at once (one round trip). */
  peopleByBrand(brands: string[]): Promise<Map<string, Person[]>>;
}

const lc = (s: string) => s.trim().toLowerCase();

// ── Supabase ───────────────────────────────────────────────────────────

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}
type NRow = {
  id: string;
  recipient_email: string;
  kind: Notification["kind"];
  task_id: string | null;
  brand_slug: string | null;
  actor_email: string | null;
  title: string;
  body: string | null;
  created_at: string;
  read_at: string | null;
  email_status: Notification["emailStatus"];
  link?: string | null;
};
const toN = (r: NRow): Notification => ({
  id: r.id,
  recipient: r.recipient_email,
  kind: r.kind,
  taskId: r.task_id,
  brandSlug: r.brand_slug,
  actor: r.actor_email,
  title: r.title,
  body: r.body,
  createdAt: r.created_at,
  readAt: r.read_at,
  emailStatus: r.email_status,
  link: r.link ?? null,
});

async function teamPeopleFor(brands: string[] | null): Promise<Map<string | null, Person[]>> {
  const db = createAdminClient();
  const [roles, assigned, users, hr] = await Promise.all([
    db.from("user_roles").select("user_id, role"),
    brands?.length ? db.from("user_brands").select("user_id, brand_slug").in("brand_slug", brands) : Promise.resolve({ data: null, error: null }),
    db.from("app_users").select("user_id, email"),
    // Names from Settings → HR when set (0009); missing table just means emails as names.
    db.from("hr_people").select("email, display_name"),
  ]);
  const byUser = new Map<string, string[]>();
  for (const r of (roles.data ?? []) as Array<{ user_id: string; role: string }>) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.role]);
  const names = new Map(((hr.data ?? []) as Array<{ email: string; display_name: string | null }>).map((h) => [lc(h.email), h.display_name ?? ""]));
  const all = ((users.data ?? []) as Array<{ user_id: string; email: string }>)
    .filter((u) => (byUser.get(u.user_id) ?? []).length > 0)
    .map((u) => ({ userId: u.user_id, p: { email: lc(u.email), name: names.get(lc(u.email)) ?? "", roles: byUser.get(u.user_id) ?? [] } }))
    .sort((a, b) => a.p.email.localeCompare(b.p.email));
  const out = new Map<string | null, Person[]>();
  if (!brands) {
    out.set(null, all.map((x) => x.p));
    return out;
  }
  const rows = (assigned.data ?? []) as Array<{ user_id: string; brand_slug: string }>;
  for (const b of brands) {
    const onBrand = new Set(rows.filter((r) => r.brand_slug === b).map((r) => r.user_id));
    out.set(b, all.filter((x) => x.p.roles.includes("admin") || (onBrand.has(x.userId) && x.p.roles.some((r) => r !== "admin"))).map((x) => x.p));
  }
  return out;
}

const teamPeople = async (brand: string | null): Promise<Person[]> => (await teamPeopleFor(brand ? [brand] : null)).get(brand) ?? [];

const supabaseStore: CollabStore = {
  async listComments(taskId) {
    const rows = check(await createAdminClient().from("task_comments").select("*").eq("task_id", taskId).order("created_at")) as Array<{
      id: string;
      task_id: string;
      author_email: string;
      body: string;
      mentions: string[];
      created_at: string;
    }>;
    return rows.map((r) => ({ id: r.id, taskId: r.task_id, author: r.author_email, body: r.body, mentions: r.mentions ?? [], createdAt: r.created_at }));
  },
  async addComment(c) {
    const r = check(
      await createAdminClient().from("task_comments").insert({ task_id: c.taskId, author_email: lc(c.author), body: c.body, mentions: c.mentions }).select("*").single(),
    ) as { id: string; created_at: string };
    return { ...c, author: lc(c.author), id: r.id, createdAt: r.created_at };
  },
  async commentCounts(taskIds) {
    if (!taskIds.length) return new Map();
    const { data, error } = await createAdminClient().from("task_comments").select("task_id").in("task_id", taskIds.slice(0, 1000));
    if (error) return new Map(); // before migration 0013: no counts
    const m = new Map<string, number>();
    for (const r of (data ?? []) as Array<{ task_id: string }>) m.set(r.task_id, (m.get(r.task_id) ?? 0) + 1);
    return m;
  },
  async listEvents(taskId) {
    const rows = check(await createAdminClient().from("task_events").select("*").eq("task_id", taskId).order("created_at")) as Array<{
      id: number;
      task_id: string;
      actor_email: string | null;
      kind: EventKind;
      detail: Record<string, string | null>;
      created_at: string;
    }>;
    return rows.map((r) => ({ id: String(r.id), taskId: r.task_id, actor: r.actor_email, kind: r.kind, detail: r.detail ?? {}, createdAt: r.created_at }));
  },
  async addEvent(e) {
    check(await createAdminClient().from("task_events").insert({ task_id: e.taskId, actor_email: e.actor, kind: e.kind, detail: e.detail }));
  },
  async addNotifications(rows) {
    if (!rows.length) return [];
    const data = check(
      await createAdminClient()
        .from("notifications")
        .insert(
          rows.map((n) => ({
            recipient_email: lc(n.recipient),
            kind: n.kind,
            task_id: n.taskId,
            brand_slug: n.brandSlug,
            actor_email: n.actor,
            title: n.title,
            body: n.body,
            email_status: n.emailStatus ?? "pending",
            // Only team notifications set a link, so task notifications keep working before 0014.
            ...(n.link ? { link: n.link } : {}),
          })),
        )
        .select("*"),
    ) as NRow[];
    return data.map(toN);
  },
  async listNotifications(email, limit = 30) {
    return ((check(await createAdminClient().from("notifications").select("*").eq("recipient_email", lc(email)).order("created_at", { ascending: false }).limit(limit)) ?? []) as NRow[]).map(toN);
  },
  async unreadCount(email) {
    const { count, error } = await createAdminClient().from("notifications").select("id", { count: "exact", head: true }).eq("recipient_email", lc(email)).is("read_at", null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  },
  async markRead(email, ids) {
    let q = createAdminClient().from("notifications").update({ read_at: new Date().toISOString() }).eq("recipient_email", lc(email)).is("read_at", null);
    if (ids !== "all") q = q.in("id", ids);
    check(await q);
  },
  async pendingEmails(limit, olderThanMs = 0) {
    const before = new Date(Date.now() - olderThanMs).toISOString();
    const since = new Date(Date.now() - 2 * 3600_000).toISOString(); // give up after 2 hours (~8 tries)
    return ((check(
      await createAdminClient().from("notifications").select("*").in("email_status", ["pending", "failed"]).lte("created_at", before).gte("created_at", since).order("created_at").limit(limit),
    ) ?? []) as NRow[]).map(toN);
  },
  async setEmailStatus(id, status, error = null) {
    check(await createAdminClient().from("notifications").update({ email_status: status, email_error: error, emailed_at: status === "sent" ? new Date().toISOString() : null }).eq("id", id));
  },
  async getPrefs(email) {
    const { data, error } = await createAdminClient().from("notification_prefs").select("*").eq("email", lc(email)).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? { instantEmail: data.instant_email as boolean, dailyDigest: data.daily_digest as boolean, lastDigestOn: (data.last_digest_on as string) ?? null } : DEFAULT_PREFS;
  },
  async setPrefs(email, p) {
    check(await createAdminClient().from("notification_prefs").upsert({ email: lc(email), instant_email: p.instantEmail, daily_digest: p.dailyDigest, updated_at: new Date().toISOString() }));
  },
  async markDigest(email, date) {
    check(await createAdminClient().from("notification_prefs").upsert({ email: lc(email), last_digest_on: date, updated_at: new Date().toISOString() }, { onConflict: "email" }));
  },
  people: (brand) => teamPeople(brand),
  everyone: () => teamPeople(null),
  async peopleByBrand(brands) {
    const m = await teamPeopleFor(brands);
    return new Map(brands.map((b) => [b, m.get(b) ?? []]));
  },
};

// ── Demo ────────────────────────────────────────────────────────────────

type Mem = { comments: TaskComment[]; events: TaskEvent[]; notes: Notification[]; prefs: Map<string, Prefs> };
const g = globalThis as unknown as { __amzCollab?: Mem };
const mem = (): Mem => (g.__amzCollab ??= { comments: [], events: [], notes: [], prefs: new Map() });
const NAMES: Record<string, string> = { "demo@amzcentric.com": "Zain", "sara@amzcentric.com": "Sara", "ali@amzcentric.com": "Ali", "nina@amzcentric.com": "Nina", "omar@amzcentric.com": "Omar" };

const demoStore: CollabStore = {
  async listComments(taskId) {
    return mem().comments.filter((c) => c.taskId === taskId);
  },
  async addComment(c) {
    const row = { ...c, author: lc(c.author), id: randomUUID(), createdAt: new Date().toISOString() };
    mem().comments.push(row);
    return row;
  },
  async commentCounts(taskIds) {
    const m = new Map<string, number>();
    for (const c of mem().comments) if (taskIds.includes(c.taskId)) m.set(c.taskId, (m.get(c.taskId) ?? 0) + 1);
    return m;
  },
  async listEvents(taskId) {
    return mem().events.filter((e) => e.taskId === taskId);
  },
  async addEvent(e) {
    mem().events.push({ ...e, id: randomUUID(), createdAt: new Date().toISOString() });
  },
  async addNotifications(rows) {
    const out = rows.map((n) => ({ ...n, recipient: lc(n.recipient), id: randomUUID(), createdAt: new Date().toISOString(), readAt: null, emailStatus: "skipped" as const, link: n.link ?? null }));
    mem().notes.push(...out);
    return out;
  },
  async listNotifications(email, limit = 30) {
    return mem()
      .notes.filter((n) => n.recipient === lc(email))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  },
  async unreadCount(email) {
    return mem().notes.filter((n) => n.recipient === lc(email) && !n.readAt).length;
  },
  async markRead(email, ids) {
    const now = new Date().toISOString();
    for (const n of mem().notes) if (n.recipient === lc(email) && !n.readAt && (ids === "all" || ids.includes(n.id))) n.readAt = now;
  },
  async pendingEmails() {
    return [];
  },
  async setEmailStatus() {},
  async getPrefs(email) {
    return mem().prefs.get(lc(email)) ?? DEFAULT_PREFS;
  },
  async setPrefs(email, p) {
    mem().prefs.set(lc(email), { ...(mem().prefs.get(lc(email)) ?? DEFAULT_PREFS), ...p });
  },
  async markDigest(email, date) {
    mem().prefs.set(lc(email), { ...(mem().prefs.get(lc(email)) ?? DEFAULT_PREFS), lastDigestOn: date });
  },
  async people(brand) {
    return DEMO_USERS.filter((u) => u.roles.length && (u.roles.includes("admin") || u.brands.includes(brand))).map((u) => ({ email: u.email, name: NAMES[u.email] ?? "", roles: [...u.roles] }));
  },
  async everyone() {
    return DEMO_USERS.filter((u) => u.roles.length).map((u) => ({ email: u.email, name: NAMES[u.email] ?? "", roles: [...u.roles] }));
  },
  async peopleByBrand(brands) {
    return new Map(await Promise.all(brands.map(async (b) => [b, await demoStore.people(b)] as const)));
  },
};

export function collabStore(): CollabStore {
  return isDemoMode() ? demoStore : supabaseStore;
}

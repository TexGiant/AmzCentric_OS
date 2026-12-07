import "server-only";
import { demoSource } from "@/lib/data/demo";
import { adminSource } from "@/lib/data/supabase";
import { isDemoMode, siteUrl } from "@/lib/env";
import type { Task } from "@/lib/meetings/store";
import { emailConfigured, sendEmail } from "@/lib/notify/email";
import { collabStore, type EventKind, type Notification, type TaskComment } from "@/lib/tasks/collab";
import {
  assignRecipients,
  commentRecipients,
  digestEmail,
  displayName,
  mentionable,
  notificationTitle,
  parseMentions,
  statusRecipients,
  taskEmail,
  type DigestTask,
  type NotifyKind,
  type Person,
  type Recipient,
  type TaskRef,
} from "@/lib/tasks/notify-rules";

/*
 * Task activity → events on the task, in-app notifications, and emails.
 * Never throws: a failure here must not undo the change someone just made; it's logged instead.
 */

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const TASK_KINDS: readonly string[] = ["assigned", "comment", "mention", "done", "reopened"] satisfies NotifyKind[];
const isTaskKind = (k: Notification["kind"]): k is NotifyKind => TASK_KINDS.includes(k);

async function brandName(slug: string): Promise<string> {
  const brands = await (isDemoMode() ? demoSource : adminSource).listBrands();
  return brands.find((b) => b.slug === slug)?.name ?? slug;
}

export function toRef(t: Task, brandNameStr?: string): TaskRef {
  return {
    id: t.id,
    brandSlug: t.brandSlug,
    brandName: brandNameStr,
    title: t.title,
    ownerEmail: t.ownerEmail,
    createdBy: t.createdBy,
    dueDate: t.dueDate,
    priority: t.priority,
    status: t.status,
  };
}

/** Record what changed, notify the right people, and email them (respecting their settings). */
export async function taskChanged(o: { before: Task | null; after: Task; actor: string }): Promise<void> {
  try {
    const store = collabStore();
    const { before, after, actor } = o;
    const events: Array<{ kind: EventKind; detail: Record<string, string | null> }> = [];
    const recipients: Recipient[] = [];
    const ref = toRef(after);
    if (!before) {
      events.push({ kind: "created", detail: { owner: after.ownerEmail ?? after.ownerName } });
      recipients.push(...assignRecipients(ref, actor));
    } else {
      if (lc(before.ownerEmail) !== lc(after.ownerEmail) || (before.ownerName ?? "") !== (after.ownerName ?? "")) {
        events.push({ kind: "assigned", detail: { from: before.ownerEmail ?? before.ownerName, to: after.ownerEmail ?? after.ownerName } });
        recipients.push(...assignRecipients(ref, actor));
      }
      if (before.status !== after.status) {
        events.push({ kind: "status", detail: { from: before.status, to: after.status } });
        recipients.push(...statusRecipients(ref, actor, after.status, before.status));
      }
      if ((before.dueDate ?? "") !== (after.dueDate ?? "")) events.push({ kind: "due", detail: { from: before.dueDate, to: after.dueDate } });
      if (before.priority !== after.priority) events.push({ kind: "priority", detail: { from: before.priority, to: after.priority } });
      if (before.title !== after.title || (before.detail ?? "") !== (after.detail ?? "")) events.push({ kind: "edited", detail: {} });
    }
    for (const e of events) await store.addEvent({ taskId: after.id, actor: lc(actor) || null, kind: e.kind, detail: e.detail });
    if (!recipients.length) return;
    const people = await store.people(after.brandSlug);
    await notify(recipients, ref, actor, null, people);
  } catch (e) {
    console.error("task notifications failed", o.after.id, e);
  }
}

export async function commentAdded(o: { task: Task; comment: TaskComment; earlierCommenters: string[]; people: Person[] }): Promise<void> {
  try {
    const ref = toRef(o.task);
    const recipients = commentRecipients(ref, o.comment.author, o.comment.mentions, o.earlierCommenters, o.people);
    await notify(recipients, ref, o.comment.author, o.comment.body, o.people);
  } catch (e) {
    console.error("comment notifications failed", o.task.id, e);
  }
}

async function notify(recipients: Recipient[], ref: TaskRef, actor: string, body: string | null, people: Person[]): Promise<void> {
  if (!recipients.length) return;
  const store = collabStore();
  const actorName = displayName(actor, people);
  const notes = await store.addNotifications(
    recipients.map((r) => ({
      recipient: r.email,
      kind: r.kind,
      taskId: ref.id,
      brandSlug: ref.brandSlug,
      actor: lc(actor) || null,
      title: notificationTitle(r.kind, actorName, ref.title),
      body: body ? body.slice(0, 500) : null,
    })),
  );
  const withBrand = { ...ref, brandName: await brandName(ref.brandSlug) };
  await deliver(notes, withBrand, actorName, body);
}

/** Email each notification now (instant emails on), or mark it skipped. */
async function deliver(notes: Notification[], ref: TaskRef, actorName: string, body: string | null): Promise<void> {
  if (isDemoMode()) return; // demo: in-app only
  const store = collabStore();
  for (const n of notes) {
    if (!isTaskKind(n.kind)) continue;
    try {
      const prefs = await store.getPrefs(n.recipient);
      if (!emailConfigured() || !prefs.instantEmail) {
        await store.setEmailStatus(n.id, "skipped", emailConfigured() ? "instant emails off" : "email not configured");
        continue;
      }
      const e = taskEmail({ site: siteUrl(), kind: n.kind, actorName, task: ref, comment: body });
      await sendEmail({ to: n.recipient, ...e });
      await store.setEmailStatus(n.id, "sent");
    } catch (err) {
      console.error("notification email failed", n.id, err);
      await store.setEmailStatus(n.id, "failed", err instanceof Error ? err.message.slice(0, 300) : String(err));
    }
  }
}

/** Cron: retry emails still pending or failed after 2 minutes (for up to 2 hours). */
export async function retryPendingEmails(): Promise<{ sent: number; failed: number; skipped: number }> {
  const store = collabStore();
  const out = { sent: 0, failed: 0, skipped: 0 };
  if (!emailConfigured()) return out;
  const pending = await store.pendingEmails(100, 2 * 60_000);
  const { meetingStore } = await import("@/lib/meetings/store");
  for (const n of pending) {
    try {
      const prefs = await store.getPrefs(n.recipient);
      const task = n.taskId ? await meetingStore().getTask(n.taskId) : null;
      if (!prefs.instantEmail || !task || !isTaskKind(n.kind)) {
        await store.setEmailStatus(n.id, "skipped", !task ? "task deleted" : "instant emails off");
        out.skipped++;
        continue;
      }
      const people = await store.people(task.brandSlug);
      const e = taskEmail({ site: siteUrl(), kind: n.kind, actorName: displayName(n.actor ?? "", people), task: { ...toRef(task), brandName: await brandName(task.brandSlug) }, comment: n.body });
      await sendEmail({ to: n.recipient, ...e });
      await store.setEmailStatus(n.id, "sent");
      out.sent++;
    } catch (err) {
      console.error("notification email retry failed", n.id, err);
      await store.setEmailStatus(n.id, "failed", err instanceof Error ? err.message.slice(0, 300) : String(err));
      out.failed++;
    }
  }
  return out;
}

/**
 * Cron, each morning: one email per person with their overdue and due-today tasks (only when
 * there are some), once per day, if they haven't turned the digest off.
 */
export async function sendDigests(today: string): Promise<{ sent: number; skipped: number; failed: number }> {
  const out = { sent: 0, skipped: 0, failed: 0 };
  if (!emailConfigured() || isDemoMode()) return out;
  const store = collabStore();
  const { meetingStore } = await import("@/lib/meetings/store");
  const [people, open, brands] = await Promise.all([store.everyone(), meetingStore().listTasks({ status: ["open", "in_progress"], limit: 5000 }), adminSource.listBrands()]);
  const names = new Map(brands.map((b) => [b.slug, b.name]));
  for (const p of people) {
    try {
      const prefs = await store.getPrefs(p.email);
      if (!prefs.dailyDigest || prefs.lastDigestOn === today) {
        out.skipped++;
        continue;
      }
      const mine = open.filter((t) => lc(t.ownerEmail) === p.email && t.dueDate && t.dueDate <= today);
      if (!mine.length) {
        out.skipped++;
        continue;
      }
      const toD = (t: Task): DigestTask => ({ ...toRef(t, names.get(t.brandSlug)), overdue: (t.dueDate ?? "") < today });
      const e = digestEmail({
        site: siteUrl(),
        name: displayName(p.email, people).split(" ")[0],
        date: today,
        unread: await store.unreadCount(p.email),
        overdue: mine.filter((t) => (t.dueDate ?? "") < today).map(toD),
        dueToday: mine.filter((t) => t.dueDate === today).map(toD),
      });
      await sendEmail({ to: p.email, ...e });
      await store.markDigest(p.email, today);
      out.sent++;
    } catch (err) {
      console.error("digest email failed", p.email, err);
      out.failed++;
    }
  }
  return out;
}

/**
 * Post a comment on a task: @mentions are matched against teammates who can open the task, the
 * comment is saved, and everyone following the task hears about it. The caller has already
 * checked the author can see the task.
 */
export async function postComment(task: Task, author: string, rawBody: string): Promise<TaskComment> {
  const body = rawBody.trim().slice(0, 5000);
  if (!body) throw new Error("Write something first.");
  const store = collabStore();
  const people = await store.people(task.brandSlug);
  const mentions = parseMentions(body, mentionable(people, toRef(task)));
  const earlier = await store.listComments(task.id);
  const comment = await store.addComment({ taskId: task.id, author: lc(author), body, mentions });
  await commentAdded({ task, comment, earlierCommenters: [...new Set(earlier.map((c) => c.author))], people });
  return comment;
}

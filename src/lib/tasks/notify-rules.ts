/*
 * Who hears about what on a task, and what the emails say. Pure (no server imports) so the
 * actions, crons and tests share it.
 *
 * Visibility mirrors the tasks RLS policy and rbac.canSeeTask: admins and brand managers on the
 * brand see every task; everyone else sees tasks they own or created. Nobody is notified about
 * a task they can't open, and nobody is notified about their own action.
 */

export type Person = { email: string; name: string; roles: string[] };
export type TaskRef = {
  id: string;
  brandSlug: string;
  brandName?: string;
  title: string;
  ownerEmail: string | null;
  createdBy: string | null;
  dueDate: string | null;
  priority: string;
  status: string;
};
export type NotifyKind = "assigned" | "comment" | "mention" | "done" | "reopened";
export type Recipient = { email: string; kind: NotifyKind };

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Can this person (a member of the task's brand) open the task? */
export function canSee(p: Pick<Person, "email" | "roles">, t: Pick<TaskRef, "ownerEmail" | "createdBy">): boolean {
  if (p.roles.includes("admin") || p.roles.includes("brand_manager")) return true;
  return lc(p.email) === lc(t.ownerEmail) || lc(p.email) === lc(t.createdBy);
}

/** Teammates who can be @mentioned on this task (they can open it). */
export function mentionable(people: Person[], t: TaskRef): Person[] {
  return people.filter((p) => canSee(p, t));
}

/** "@ali", "@ali.khan" or "@ali@amzcentric.com" → the matching teammates' emails. */
export function parseMentions(body: string, people: Person[]): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(/(^|[\s(,])@([a-z0-9._%+-]+(?:@[a-z0-9.-]+\.[a-z]{2,})?)/gi)) {
    const token = lc(m[2]).replace(/[.,]+$/, "");
    const hit = people.find((p) => lc(p.email) === token || lc(p.email).split("@")[0] === token);
    if (hit) out.add(lc(hit.email));
  }
  return [...out];
}

/** The new owner hears about it, unless they assigned it to themselves. */
export function assignRecipients(t: TaskRef, actor: string): Recipient[] {
  const owner = lc(t.ownerEmail);
  return owner && owner !== lc(actor) ? [{ email: owner, kind: "assigned" }] : [];
}

/** Done → the creator and owner hear (not the person who closed it). Reopened → the owner. */
export function statusRecipients(t: TaskRef, actor: string, to: string, from: string): Recipient[] {
  const a = lc(actor);
  const list = to === "done" ? [t.createdBy, t.ownerEmail] : from === "done" ? [t.ownerEmail] : [];
  const kind: NotifyKind = to === "done" ? "done" : "reopened";
  return [...new Set(list.map(lc).filter((e) => e && e !== a))].map((email) => ({ email, kind }));
}

/**
 * A comment notifies: anyone @mentioned (as "mention"), then the owner, the creator and earlier
 * commenters (as "comment") — only people who can see the task, never the author.
 */
export function commentRecipients(t: TaskRef, actor: string, mentions: string[], earlierCommenters: string[], people: Person[]): Recipient[] {
  const a = lc(actor);
  const can = new Map(people.map((p) => [lc(p.email), canSee(p, t)]));
  const ok = (e: string) => e && e !== a && can.get(e) === true;
  const out = new Map<string, NotifyKind>();
  for (const e of mentions.map(lc)) if (ok(e)) out.set(e, "mention");
  for (const e of [t.ownerEmail, t.createdBy, ...earlierCommenters].map(lc)) if (ok(e) && !out.has(e)) out.set(e, "comment");
  return [...out.entries()].map(([email, kind]) => ({ email, kind }));
}

export function notificationTitle(kind: NotifyKind, actorName: string, taskTitle: string): string {
  const t = `“${taskTitle.length > 80 ? `${taskTitle.slice(0, 77)}…` : taskTitle}”`;
  switch (kind) {
    case "assigned":
      return `${actorName} assigned you ${t}`;
    case "mention":
      return `${actorName} mentioned you on ${t}`;
    case "comment":
      return `${actorName} commented on ${t}`;
    case "done":
      return `${actorName} completed ${t}`;
    case "reopened":
      return `${actorName} reopened ${t}`;
  }
}

/** "ali.khan@amzcentric.com" → "Ali Khan" when there's no better name. */
export function displayName(email: string, people: Person[] = []): string {
  const p = people.find((x) => lc(x.email) === lc(email));
  if (p?.name) return p.name;
  if (lc(email) === "claude") return "Claude";
  return lc(email)
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

// ── Emails ──────────────────────────────────────────────────────────────

/** "2026-12-11" → "Fri, Dec 11" (a calendar date, no timezone shift). */
export function dayLabel(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function shell(site: string, heading: string, inner: string, footer: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f8;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb">
<tr><td style="background:#ffffff;padding:18px 24px;border-bottom:3px solid #f8a42e"><img src="${esc(site)}/brand/email-logo.png" alt="AmzCentric OS" height="26" style="display:block"></td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 14px;font-size:18px;line-height:1.35;color:#000f22">${heading}</h1>${inner}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#6b7280">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

export const button = (href: string, label: string) =>
  `<a href="${esc(href)}" style="display:inline-block;margin-top:18px;background:#f8a42e;color:#000814;text-decoration:none;font-weight:bold;font-size:14px;padding:11px 20px;border-radius:999px">${esc(label)}</a>`;

const footer = (site: string) => `You get these emails from AmzCentric OS. Turn them off under My Tasks → Email settings (${esc(site.replace(/^https?:\/\//, ""))}/tasks).`;

export function taskEmail(o: {
  site: string;
  kind: NotifyKind;
  actorName: string;
  task: TaskRef;
  comment?: string | null;
}): { subject: string; html: string; text: string } {
  const link = `${o.site}/tasks/${o.task.id}`;
  const subject = notificationTitle(o.kind, o.actorName, o.task.title);
  const facts = [o.task.brandName ?? o.task.brandSlug, o.task.dueDate ? `Due ${dayLabel(o.task.dueDate)}` : null, o.task.priority === "high" ? "High priority" : null].filter(Boolean).join(" · ");
  const quote = o.comment
    ? `<div style="margin-top:14px;padding:12px 14px;border-left:3px solid #f8a42e;background:#fef8ee;border-radius:6px;font-size:14px;line-height:1.5;white-space:pre-wrap">${esc(o.comment.slice(0, 1500))}</div>`
    : "";
  const html = shell(o.site, esc(subject), `<p style="margin:0;font-size:13px;color:#6b7280">${esc(facts)}</p>${quote}${button(link, o.kind === "assigned" ? "Open the task" : "Reply on the task")}`, footer(o.site));
  const text = `${subject}\n${facts}\n${o.comment ? `\n"${o.comment.slice(0, 1500)}"\n` : ""}\nOpen: ${link}`;
  return { subject, html, text };
}

export type DigestTask = TaskRef & { overdue: boolean };

export function digestEmail(o: { site: string; name: string; dueToday: DigestTask[]; overdue: DigestTask[]; unread: number; date: string }): { subject: string; html: string; text: string } {
  const n = o.dueToday.length + o.overdue.length;
  const subject = `${n} task${n === 1 ? " needs" : "s need"} you today${o.overdue.length ? ` (${o.overdue.length} overdue)` : ""}`;
  const row = (t: DigestTask) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #f0f1f3;font-size:14px"><a href="${esc(`${o.site}/tasks/${t.id}`)}" style="color:#000f22;font-weight:bold;text-decoration:none">${esc(t.title)}</a><br><span style="font-size:12px;color:${t.overdue ? "#dc2626" : "#6b7280"}">${esc(t.brandName ?? t.brandSlug)} · ${t.overdue ? `Overdue since ${esc(t.dueDate ? dayLabel(t.dueDate) : "")}` : "Due today"}</span></td></tr>`;
  const section = (title: string, list: DigestTask[]) => (list.length ? `<h2 style="margin:18px 0 4px;font-size:14px;color:#6b7280">${title}</h2><table role="presentation" width="100%">${list.map(row).join("")}</table>` : "");
  const inner = `<p style="margin:0;font-size:14px">Good morning ${esc(o.name)}, here's what's on your plate.</p>${section("Overdue", o.overdue)}${section("Due today", o.dueToday)}${
    o.unread ? `<p style="margin-top:16px;font-size:13px;color:#6b7280">${o.unread} unread notification${o.unread === 1 ? "" : "s"} in the app.</p>` : ""
  }${button(`${o.site}/tasks`, "Open My Tasks")}`;
  const text = `${subject}\n\n${[...o.overdue, ...o.dueToday].map((t) => `- ${t.title} (${t.brandName ?? t.brandSlug}, ${t.overdue ? `overdue since ${t.dueDate ? dayLabel(t.dueDate) : ""}` : "due today"}) ${o.site}/tasks/${t.id}`).join("\n")}\n\n${o.site}/tasks`;
  return { subject, html: shell(o.site, esc(subject), inner, footer(o.site)), text };
}

/**
 * "Ali", "ali", "ali.khan", "Ali Khan" or an email → the teammates it could mean (from `people`).
 * Exact email or full-name matches win over first-name matches.
 */
export function matchPeople(query: string, people: Person[]): Person[] {
  const q = lc(query).replace(/^@/, "");
  if (!q) return [];
  const exact = people.filter((p) => lc(p.email) === q || lc(p.email).split("@")[0] === q || lc(p.name) === q || lc(displayName(p.email, people)) === q);
  if (exact.length) return exact;
  return people.filter((p) => {
    const first = lc(displayName(p.email, people)).split(" ")[0];
    return first === q || lc(p.email).split("@")[0].split(/[._-]/)[0] === q;
  });
}

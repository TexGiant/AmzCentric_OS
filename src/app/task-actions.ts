"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { meetingStore } from "@/lib/meetings/store";
import { canSeeTask } from "@/lib/rbac";
import { collabStore } from "@/lib/tasks/collab";
import { postComment } from "@/lib/tasks/notify";

export type CommentState = { ok?: boolean; error?: string; at?: number };
export type PrefsState = { ok?: boolean; error?: string; message?: string };

/** Comment on a task you can see; @mentions and followers are notified. */
export async function addTaskComment(_: CommentState, form: FormData): Promise<CommentState> {
  const a = await requireAccess();
  const id = String(form.get("task_id") ?? "").trim();
  const body = String(form.get("body") ?? "").trim();
  const t = id ? await meetingStore({ asUser: true }).getTask(id) : null;
  if (!t || !canSeeTask(a, t)) return { error: "You don't have access to do that." };
  if (!body) return { error: "Write something first." };
  if (body.length > 5000) return { error: "Keep it under 5,000 characters." };
  try {
    const c = await postComment(t, a.email, body);
    await audit({ action: "task.comment", actor: a, brand: t.brandSlug, target: t.id, detail: { comment: c.id, mentions: c.mentions.length } });
  } catch (e) {
    console.error("comment failed", t.id, e);
    return { error: "Could not post the comment. Try again." };
  }
  revalidatePath(`/tasks/${t.id}`);
  revalidatePath("/tasks");
  return { ok: true, at: Date.now() };
}

/** Your own email settings: instant task emails and the morning digest. */
export async function saveEmailPrefs(_: PrefsState, form: FormData): Promise<PrefsState> {
  const a = await requireAccess();
  const p = { instantEmail: form.get("instant_email") === "on", dailyDigest: form.get("daily_digest") === "on" };
  try {
    await collabStore().setPrefs(a.email, p);
    await audit({ action: "notifications.prefs", actor: a, target: a.email, detail: p });
  } catch (e) {
    console.error("save email prefs failed", e);
    return { error: "Could not save. Try again." };
  }
  revalidatePath("/tasks");
  return { ok: true, message: "Saved." };
}

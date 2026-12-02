"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { SKIP_REASONS, type SkipReason } from "@/lib/changes/rules";
import { changeStore, type ChangeView } from "@/lib/changes/store";
import { syncChangeHistory } from "@/lib/changes/sync";
import { ACTION_CATEGORIES, type ActionCategory } from "@/lib/data/types";
import { addDays, todayUtc } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { allowedActionCategories, can, type Access } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";

export type FormState = { ok?: boolean; error?: string; message?: string };

const NO: FormState = { error: "You don't have access to do that." };
const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

function refresh(brand: string) {
  revalidatePath(`/dashboard/${brand}`, "layout");
}

/** The selected changes, only if they belong to this brand and are still waiting. */
async function selected(brand: string, ids: string[]): Promise<ChangeView[] | { error: string }> {
  if (!ids.length) return { error: "Select at least one change." };
  if (ids.length > 500) return { error: "Select at most 500 changes at a time." };
  const all = await changeStore().list(brand, addDays(todayUtc(), -95), addDays(todayUtc(), 1));
  const rows = all.filter((c) => ids.includes(c.id));
  if (rows.length !== new Set(ids).size) return { error: "Some of those changes aren't on this brand any more. Reload the page." };
  if (rows.some((c) => c.status === "logged")) return { error: "Some of those changes are already in the Action Log. Reload the page." };
  return rows;
}

function mayLog(a: Access, brand: string, rows: ChangeView[]): boolean {
  if (!can(a, "actions.log", brand)) return false;
  const allowed = allowedActionCategories(a, ACTION_CATEGORIES.map((c) => c.value));
  return rows.every((c) => allowed.includes(c.category));
}

/** One Action Log entry for the selected changes; the changes are then marked "Logged". */
export async function logChangesAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await requireAccess();
  const brand = str(form, "brand");
  const ids = form.getAll("id").map(String);
  const rows = await selected(brand, ids);
  if ("error" in rows) return rows;
  if (!mayLog(a, brand, rows)) return { error: "Your role can't log these changes. Ask a PPC or brand manager." };
  const category = str(form, "category") as ActionCategory;
  const description = str(form, "description").slice(0, 500);
  const actionDate = str(form, "action_date");
  if (!ACTION_CATEGORIES.some((c) => c.value === category) || !allowedActionCategories(a, ACTION_CATEGORIES.map((c) => c.value)).includes(category))
    return { error: "Pick a category you can log." };
  if (description.length < 5) return { error: "Describe the change (what and why), with numbers." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(actionDate)) return { error: "Pick the date." };
  const campaignIds = [...new Set(rows.map((c) => c.campaignId).filter(Boolean))];
  const campaignId = campaignIds.length === 1 ? (campaignIds[0] as string) : null;
  const campaignName = campaignId ? (rows.find((c) => c.campaignId === campaignId)?.campaignName ?? null) : null;

  let actionId: string;
  if (isDemoMode()) {
    actionId = randomUUID(); // demo: the Action Log itself isn't saved
  } else {
    const { data, error } = await createAdminClient()
      .from("action_log")
      .insert({ brand_slug: brand, category, description, action_date: actionDate, campaign_id: campaignId, campaign_name: campaignName, author_email: a.email })
      .select("id")
      .single();
    if (error) return { error: error.message };
    actionId = (data as { id: string }).id;
  }
  const n = await changeStore().markLogged(brand, rows.map((c) => c.id), actionId, a.email);
  await audit({ action: "action.create", actor: a, brand, target: campaignId, detail: { category, description, action_date: actionDate, from_changes: n } });
  refresh(brand);
  return { ok: true, message: `Logged: ${n} change${n === 1 ? "" : "s"} now in the Action Log${isDemoMode() ? " (demo: not saved)" : ""}.` };
}

/** "No Action Log entry needed" with a reason (e.g. an automated bid rule), so nothing stays open. */
export async function skipChangesAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await requireAccess();
  const brand = str(form, "brand");
  const rows = await selected(brand, form.getAll("id").map(String));
  if ("error" in rows) return rows;
  if (!mayLog(a, brand, rows)) return NO;
  const reason = str(form, "reason") as SkipReason;
  const note = str(form, "note").slice(0, 300) || null;
  if (!SKIP_REASONS.includes(reason)) return { error: "Pick a reason." };
  if (reason === "other" && !note) return { error: "Say why no Action Log entry is needed." };
  const n = await changeStore().markSkipped(brand, rows.map((c) => c.id), reason, note, a.email);
  await audit({ action: "changes.skip", actor: a, brand, detail: { count: n, reason, note } });
  refresh(brand);
  return { ok: true, message: `Marked ${n} change${n === 1 ? "" : "s"} as not needing an Action Log entry.` };
}

export async function reopenChangeAction(form: FormData): Promise<void> {
  const a = await requireAccess();
  const brand = str(form, "brand");
  const id = str(form, "id");
  if (!can(a, "actions.log", brand) || !id) return;
  const n = await changeStore().reopen(brand, [id]);
  if (n) await audit({ action: "changes.reopen", actor: a, brand, target: id });
  refresh(brand);
}

/** Admins: pull this brand's changes from Amazon now instead of waiting for the 2-hourly sync. */
export async function syncChangesNowAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await requireAccess();
  const brand = str(form, "brand");
  if (!can(a, "settings") || !can(a, "actions.view", brand)) return NO;
  if (isDemoMode()) return { ok: true, message: "Demo mode: the sync runs against Amazon only when connected." };
  const { data, error } = await createAdminClient().from("amazon_profiles").select("profile_id").eq("brand_slug", brand).eq("enabled", true);
  if (error) return { error: error.message };
  const ids = (data ?? []).map((p: { profile_id: string }) => p.profile_id);
  if (!ids.length) return { error: "This brand has no enabled Amazon profile." };
  const r = await syncChangeHistory({ profileIds: ids, deadline: Date.now() + 50_000 });
  await audit({ action: "changes.sync", actor: a, brand, detail: { added: r.added, errors: r.errors.length } });
  refresh(brand);
  if (r.errors.length) return { error: `Sync finished with errors: ${r.errors[0]}` };
  return { ok: true, message: `Synced: ${r.added} new change${r.added === 1 ? "" : "s"}.` };
}

"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { isDemoMode } from "@/lib/env";
import { EXPENSE_CATEGORIES, costStart, parseAmount, parseGoal, parsePastedCosts, type Expense, type ExpenseCategory, type PastedCost, type SkuGoal } from "@/lib/profit/rules";
import { demoEntered, enteredCosts } from "@/lib/profit/store";
import { can } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";

/** What the team enters for profit: product costs, goals and expenses Amazon doesn't charge. */

export type FormState = { ok?: boolean; error?: string; message?: string };

const NO: FormState = { error: "You don't have access to do that." };
const FAILED: FormState = { error: "Couldn't save. Try again; if it keeps happening, check that migration 0019 has been run." };
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const isDate = (v: string) => YMD.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

async function editor(brand: string) {
  const a = await requireAccess();
  return can(a, "fees", brand) ? a : null;
}

type Change = { sku: string; cost: number | null; goal: Pick<SkuGoal, "kind" | "value"> | null | "clear" };

/** Save costs and goals. `from` = the day new costs start; without it the current cost is corrected. */
async function saveChanges(brand: string, email: string, changes: Change[], from: string | null): Promise<string | null> {
  const entered = await enteredCosts(brand);
  if (!entered.ready) return "migration 0019 has not been run";
  const costs = changes.flatMap((c) => (c.cost == null ? [] : [{ sku: c.sku, validFrom: costStart(entered.costs.filter((x) => x.sku === c.sku), from), unitCost: c.cost }]));
  const goals = changes.flatMap((c) => (c.goal && c.goal !== "clear" ? [{ sku: c.sku, ...c.goal }] : []));
  const cleared = changes.filter((c) => c.goal === "clear").map((c) => c.sku);
  if (isDemoMode()) {
    const d = await demoEntered(brand);
    d.costs = [...d.costs.filter((x) => !costs.some((c) => c.sku === x.sku && c.validFrom === x.validFrom)), ...costs];
    d.goals = [...d.goals.filter((x) => !cleared.includes(x.sku) && !goals.some((n) => n.sku === x.sku)), ...goals];
    return null;
  }
  const db = createAdminClient();
  const stamp = { brand_slug: brand, updated_by: email, updated_at: new Date().toISOString() };
  const results = [
    costs.length ? await db.from("sku_costs").upsert(costs.map((c) => ({ ...stamp, sku: c.sku, valid_from: c.validFrom, unit_cost: c.unitCost }))) : null,
    goals.length ? await db.from("sku_goals").upsert(goals.map((n) => ({ ...stamp, ...n }))) : null,
    cleared.length ? await db.from("sku_goals").delete().eq("brand_slug", brand).in("sku", cleared) : null,
  ];
  return results.find((r) => r?.error)?.error?.message ?? null;
}

function done(brand: string, message: string): FormState {
  revalidatePath(`/dashboard/${brand}/profit`);
  return { ok: true, message };
}

/** The product table: only the cells that changed are saved. */
export async function saveCostsAction(_: FormState, form: FormData): Promise<FormState> {
  const brand = str(form, "brand");
  const a = await editor(brand);
  if (!a) return NO;
  const from = str(form, "from") || null;
  if (from && !isDate(from)) return { error: "Pick the date the new costs start." };
  const field = (k: string) => form.getAll(k).map((v) => String(v).trim());
  const [skus, costs, costsWere, goals, goalsWere] = ["sku", "cost", "cost_was", "goal", "goal_was"].map(field);
  const changes: Change[] = [];
  for (const [i, sku] of skus.entries()) {
    const costChanged = costs[i] !== costsWere[i];
    const goalChanged = goals[i] !== goalsWere[i];
    if (!sku || (!costChanged && !goalChanged)) continue;
    const cost = costChanged ? parseAmount(costs[i] ?? "") : null;
    if (costChanged && cost == null) return { error: `${sku}: enter the cost per unit as a number, such as 4.20.` };
    const goal = !goalChanged ? null : goals[i] ? parseGoal(goals[i]) : "clear";
    if (goalChanged && !goal) return { error: `${sku}: enter the goal as a margin (25%) or an amount per month (500).` };
    changes.push({ sku: sku.slice(0, 80), cost, goal });
  }
  if (!changes.length) return { message: "Nothing changed." };
  const failed = await saveChanges(brand, a.email, changes, from);
  if (failed) {
    console.error("saving product costs failed", brand, failed);
    return FAILED;
  }
  await audit({ action: "profit.costs", actor: a, brand, target: changes.length === 1 ? changes[0].sku : `${changes.length} SKUs`, detail: { from, changes: changes.slice(0, 100) } });
  return done(brand, `Saved ${changes.length} product${changes.length > 1 ? "s" : ""}.`);
}

/** Rows pasted from a spreadsheet. Nothing is saved unless every row can be read. */
export async function pasteCostsAction(_: FormState, form: FormData): Promise<FormState> {
  const brand = str(form, "brand");
  const a = await editor(brand);
  if (!a) return NO;
  const from = str(form, "from") || null;
  if (from && !isDate(from)) return { error: "Pick the date the new costs start." };
  const { rows, bad } = parsePastedCosts(String(form.get("rows") ?? "").slice(0, 500_000));
  if (bad.length) return { error: `Nothing saved. ${bad.length} row${bad.length > 1 ? "s" : ""} couldn't be read, starting with: ${bad[0]}` };
  if (!rows.length) return { error: "Paste at least one row: SKU, cost, and a goal if you have one." };
  if (rows.length > 5000) return { error: "That's more than 5,000 rows. Paste them in parts." };
  const failed = await saveChanges(brand, a.email, rows.map((r: PastedCost) => ({ sku: r.sku.slice(0, 80), cost: r.cost, goal: r.goal })), from);
  if (failed) {
    console.error("saving pasted costs failed", brand, failed);
    return FAILED;
  }
  await audit({ action: "profit.costs", actor: a, brand, target: `${rows.length} SKUs pasted`, detail: { from, rows: rows.length } });
  return done(brand, `Saved ${rows.length} product${rows.length > 1 ? "s" : ""}.`);
}

export async function addExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  const brand = str(form, "brand");
  const a = await editor(brand);
  if (!a) return NO;
  const name = str(form, "name").slice(0, 120);
  const category = str(form, "category") as ExpenseCategory;
  const amount = parseAmount(str(form, "amount"));
  const frequency = str(form, "frequency") as Expense["frequency"];
  const startsOn = str(form, "starts_on");
  const endsOn = frequency === "monthly" ? str(form, "ends_on") || null : null;
  const sku = str(form, "sku").slice(0, 80) || null;
  if (!name) return { error: "Give the expense a name." };
  if (!EXPENSE_CATEGORIES.some((c) => c.value === category)) return { error: "Pick a type." };
  if (!amount) return { error: "Enter the amount, such as 850." };
  if (frequency !== "once" && frequency !== "monthly") return { error: "Pick how often it's paid." };
  if (!isDate(startsOn)) return { error: "Pick the date." };
  if (endsOn && (!isDate(endsOn) || endsOn < startsOn)) return { error: "The end date must be after the start." };
  if (isDemoMode()) (await demoEntered(brand)).expenses.unshift({ id: randomUUID(), name, category, amount, frequency, startsOn, endsOn, sku });
  else {
    const { error } = await createAdminClient().from("brand_expenses").insert({ brand_slug: brand, name, category, amount, frequency, starts_on: startsOn, ends_on: endsOn, sku, created_by: a.email });
    if (error) {
      console.error("saving an expense failed", brand, error);
      return FAILED;
    }
  }
  await audit({ action: "profit.expense_add", actor: a, brand, target: name, detail: { category, amount, frequency, startsOn, endsOn, sku } });
  return done(brand, "Expense added.");
}

export async function deleteExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  const brand = str(form, "brand");
  const a = await editor(brand);
  if (!a) return NO;
  const id = str(form, "id");
  const row = (await enteredCosts(brand)).expenses.find((e) => e.id === id);
  if (!row) return { error: "That expense is already gone. Refresh the page." };
  if (isDemoMode()) {
    const d = await demoEntered(brand);
    d.expenses = d.expenses.filter((e) => e.id !== id);
  } else {
    const { error } = await createAdminClient().from("brand_expenses").delete().eq("id", id).eq("brand_slug", brand);
    if (error) {
      console.error("deleting an expense failed", brand, error);
      return FAILED;
    }
  }
  await audit({ action: "profit.expense_delete", actor: a, brand, target: row.name, detail: row });
  return done(brand, "Deleted.");
}

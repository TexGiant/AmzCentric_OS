"use client";

import { useActionState } from "react";
import { addExpenseAction, deleteExpenseAction, pasteCostsAction, saveCostsAction, type FormState } from "@/app/profit-actions";
import { PendingButton } from "@/components/settings-forms";
import { buttonClass, cn, inputClass, labelClass, selectClass } from "@/components/ui";
import { keepPage } from "@/lib/keep-page";
import { EXPENSE_CATEGORIES } from "@/lib/profit/rules";

const saveCosts = keepPage(saveCostsAction);
const pasteCosts = keepPage(pasteCostsAction);
const addExpense = keepPage(addExpenseAction);
const deleteExpense = keepPage(deleteExpenseAction);

function Status({ state }: { state: FormState }) {
  if (state.error) return <p role="alert" className="text-xs font-semibold text-bad">{state.error}</p>;
  if (state.message) return <p role="status" className="text-xs font-semibold text-good">{state.message}</p>;
  return null;
}

function StartDate() {
  return (
    <label className="w-44">
      <span className={labelClass}>New costs start on</span>
      <input type="date" name="from" className={inputClass} />
    </label>
  );
}
const START_HELP = "Leave the date empty to correct a cost, or to enter a first one (it then counts for all past sales). Pick a date when the cost changed, so earlier sales keep the old one.";

export type CostRow = { sku: string; name: string; units: number; cost: string; goal: string };

export function CostsForm({ brand, rows }: { brand: string; rows: CostRow[] }) {
  const [state, action] = useActionState(saveCosts, {});
  return (
    <form action={action} key={rows.map((r) => `${r.sku}|${r.cost}|${r.goal}`).join()}>
      <input type="hidden" name="brand" value={brand} />
      <div className="max-h-[480px] overflow-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-line bg-canvas text-[11px] font-bold tracking-[0.1em] text-muted uppercase">
              <th className="py-3 pr-3 pl-6 text-left">Product</th>
              <th className="px-3 text-right">Units</th>
              <th className="w-36 px-3 text-left">Cost per unit</th>
              <th className="w-36 pr-6 pl-3 text-left">Profit goal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.sku}>
                <td className="py-2 pr-3 pl-6">
                  <div className="font-semibold text-ink">{r.sku}</div>
                  {r.name && <div className="max-w-[340px] truncate text-xs text-muted">{r.name}</div>}
                  <input type="hidden" name="sku" value={r.sku} />
                  <input type="hidden" name="cost_was" value={r.cost} />
                  <input type="hidden" name="goal_was" value={r.goal} />
                </td>
                <td className="px-3 text-right tabular">{r.units.toLocaleString("en-US")}</td>
                <td className="px-3 py-2">
                  <input name="cost" defaultValue={r.cost} inputMode="decimal" placeholder="Missing" aria-label={`Cost per unit for ${r.sku}`} className={cn(inputClass, "h-9", !r.cost && "border-warn")} />
                </td>
                <td className="py-2 pr-6 pl-3">
                  <input name="goal" defaultValue={r.goal} placeholder="25% or 500" aria-label={`Profit goal for ${r.sku}`} className={cn(inputClass, "h-9")} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end gap-4 border-t border-line px-6 py-4">
        <StartDate />
        <PendingButton className={buttonClass.primary} pendingText="Saving…">
          Save costs and goals
        </PendingButton>
        <Status state={state} />
        <p className="w-full text-xs text-muted">{START_HELP}</p>
      </div>
    </form>
  );
}

export function PasteCostsForm({ brand }: { brand: string }) {
  const [state, action] = useActionState(pasteCosts, {});
  return (
    <details className="border-t border-line px-6 py-4">
      <summary className="cursor-pointer text-sm font-semibold text-brand-ink">Paste many at once from a spreadsheet</summary>
      <form action={action} className="mt-3 flex flex-wrap items-end gap-4">
        <input type="hidden" name="brand" value={brand} />
        <label className="w-full">
          <span className={labelClass}>One product per row: SKU, cost per unit, profit goal (optional)</span>
          <textarea name="rows" rows={6} required placeholder={"SKU-1\t4.20\t25%\nSKU-2\t6.75\t500"} className={cn(inputClass, "h-auto py-2 font-mono text-xs")} />
        </label>
        <StartDate />
        <PendingButton className={buttonClass.secondary} pendingText="Saving…">
          Save pasted rows
        </PendingButton>
        <Status state={state} />
      </form>
    </details>
  );
}

export function ExpenseForm({ brand, today, skus }: { brand: string; today: string; skus: string[] }) {
  const [state, action] = useActionState(addExpense, {});
  return (
    <form action={action} className="grid gap-4 p-6 sm:grid-cols-2">
      <input type="hidden" name="brand" value={brand} />
      <label>
        <span className={labelClass}>What is it for?</span>
        <input name="name" required maxLength={120} placeholder="e.g. 3PL storage" className={inputClass} />
      </label>
      <label>
        <span className={labelClass}>Type</span>
        <select name="category" className={selectClass}>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={labelClass}>Amount</span>
        <input name="amount" required inputMode="decimal" placeholder="850" className={inputClass} />
      </label>
      <label>
        <span className={labelClass}>Paid</span>
        <select name="frequency" className={selectClass} defaultValue="monthly">
          <option value="monthly">Every month</option>
          <option value="once">Once</option>
        </select>
      </label>
      <label>
        <span className={labelClass}>Date, or first day</span>
        <input type="date" name="starts_on" required defaultValue={today} className={inputClass} />
      </label>
      <label>
        <span className={labelClass}>Last day (monthly, optional)</span>
        <input type="date" name="ends_on" className={inputClass} />
      </label>
      <label className="sm:col-span-2">
        <span className={labelClass}>Product</span>
        <select name="sku" className={selectClass} defaultValue="">
          <option value="">Whole brand (shared by all products)</option>
          {skus.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <PendingButton className={buttonClass.secondary} pendingText="Adding…">
          Add expense
        </PendingButton>
        <Status state={state} />
      </div>
    </form>
  );
}

export function DeleteExpense({ brand, id, name }: { brand: string; id: string; name: string }) {
  const [state, action] = useActionState(deleteExpense, {});
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="brand" value={brand} />
      <input type="hidden" name="id" value={id} />
      <span className="sr-only">{name}</span>
      <PendingButton className={buttonClass.danger} pendingText="Deleting…">
        Delete
      </PendingButton>
      <Status state={state} />
    </form>
  );
}

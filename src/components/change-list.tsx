"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { logChangesAction, reopenChangeAction, skipChangesAction, syncChangesNowAction, type FormState } from "@/app/change-actions";
import { PendingButton } from "@/components/settings-forms";
import { Pill, buttonClass, cn, inputClass, labelClass, selectClass, type Tone } from "@/components/ui";
import { CHANGE_STATUS_LABELS, SKIP_LABELS, SKIP_REASONS, suggestEntry, type AdChange, type ChangeStatus } from "@/lib/changes/rules";
import { ACTION_CATEGORIES, type ActionCategory } from "@/lib/data/types";
import { keepPage } from "@/lib/keep-page";

const syncChangesNow = keepPage(syncChangesNowAction);

export type ChangeItem = Pick<AdChange, "id" | "entityType" | "changeType" | "previousValue" | "newValue" | "metadata" | "campaignId" | "changeDate" | "changedAt"> & {
  campaignName: string | null;
  adProduct: string | null;
  status: ChangeStatus;
  text: string;
  category: ActionCategory;
  skipReason: string | null;
  skipNote: string | null;
  handledBy: string | null;
};

const STATUS_TONE: Record<ChangeStatus, Tone> = { open: "bad", logged: "good", skipped: "neutral", before: "outline" };
const FILTERS: Array<{ key: "open" | "all" | "logged" | "skipped"; label: string }> = [
  { key: "open", label: "Not logged" },
  { key: "all", label: "All" },
  { key: "logged", label: "Logged" },
  { key: "skipped", label: "Not needed" },
];

function Status({ state }: { state: FormState }) {
  if (state.error) return <p className="text-xs font-semibold text-bad">{state.error}</p>;
  if (state.message) return <p className="text-xs font-semibold text-good">{state.message}</p>;
  return null;
}

const time = (iso: string, tz: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function ChangeList({
  brand,
  items,
  timezone,
  canLog,
  allowedCategories,
}: {
  brand: string;
  items: ChangeItem[];
  timezone: string;
  canLog: boolean;
  allowedCategories: ActionCategory[];
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>(items.some((c) => c.status === "open") ? "open" : "all");
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<"log" | "skip" | null>(null);
  const shown = useMemo(() => items.filter((c) => filter === "all" || c.status === filter), [items, filter]);
  const selectable = (c: ChangeItem) => canLog && (c.status === "open" || c.status === "before") && allowedCategories.includes(c.category);
  const chosen = items.filter((c) => picked.includes(c.id));
  const byDay = useMemo(() => {
    const m = new Map<string, ChangeItem[]>();
    for (const c of shown) m.set(c.changeDate, [...(m.get(c.changeDate) ?? []), c]);
    return [...m.entries()];
  }, [shown]);
  const count = (k: string) => (k === "all" ? items.length : items.filter((c) => c.status === k).length);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-3">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cn("rounded-pill px-3 py-1.5 text-xs font-bold", filter === f.key ? "bg-navy-800 text-white" : "bg-canvas text-ink-2 hover:bg-line")}
          >
            {f.label} <span className="opacity-70">{count(f.key)}</span>
          </button>
        ))}
        {canLog && shown.some(selectable) && (
          <button className="ml-auto text-xs font-semibold text-brand-ink hover:underline" onClick={() => setPicked(shown.filter(selectable).map((c) => c.id))}>
            Select all shown
          </button>
        )}
      </div>

      {byDay.length === 0 && <p className="px-6 py-10 text-center text-sm text-muted">{filter === "open" ? "Every change is logged. Nice." : "No changes in this period."}</p>}
      {byDay.map(([d, rows]) => (
        <div key={d}>
          <div className="bg-canvas px-6 py-2 text-[11px] font-bold tracking-[0.12em] text-muted uppercase">{day(d)}</div>
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id} className={cn("flex items-start gap-3 px-6 py-3", picked.includes(c.id) && "bg-brand-soft")}>
                <input
                  type="checkbox"
                  aria-label="Select change"
                  className="mt-1 size-4 accent-[var(--color-brand)] disabled:opacity-30"
                  disabled={!selectable(c)}
                  checked={picked.includes(c.id)}
                  onChange={() => toggle(c.id)}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-ink">{c.text}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    {time(c.changedAt, timezone)} · {c.campaignName ?? (c.campaignId ? `Campaign ${c.campaignId}` : "—")}
                    {c.adProduct ? ` · ${c.adProduct}` : ""}
                    {c.status === "skipped" && c.skipReason && ` · ${SKIP_LABELS[c.skipReason as keyof typeof SKIP_LABELS] ?? c.skipReason}${c.skipNote ? `: ${c.skipNote}` : ""}`}
                    {c.handledBy && c.status !== "open" && ` · ${c.handledBy}`}
                  </div>
                </div>
                <Pill tone={STATUS_TONE[c.status]} dot>
                  {CHANGE_STATUS_LABELS[c.status]}
                </Pill>
                {c.status === "skipped" && canLog && (
                  <form action={reopenChangeAction}>
                    <input type="hidden" name="brand" value={brand} />
                    <input type="hidden" name="id" value={c.id} />
                    <button className="text-xs font-semibold text-muted hover:text-ink hover:underline">Undo</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}

      {chosen.length > 0 && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-surface px-6 py-4 shadow-[0_-8px_24px_rgba(0,15,34,0.08)]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink">{chosen.length} selected</span>
            <button className={cn(buttonClass.primary, buttonClass.small)} onClick={() => setMode("log")}>
              Add to Action Log
            </button>
            <button className={cn(buttonClass.secondary, buttonClass.small)} onClick={() => setMode("skip")}>
              Mark not needed
            </button>
            <button className={cn(buttonClass.ghost, buttonClass.small)} onClick={() => (setPicked([]), setMode(null))}>
              Clear
            </button>
          </div>
          {mode === "log" && <LogForm key={picked.join(",")} brand={brand} chosen={chosen} allowed={allowedCategories} onDone={() => (setPicked([]), setMode(null))} />}
          {mode === "skip" && <SkipForm key={picked.join(",")} brand={brand} chosen={chosen} onDone={() => (setPicked([]), setMode(null))} />}
        </div>
      )}
    </div>
  );
}

function LogForm({ brand, chosen, allowed, onDone }: { brand: string; chosen: ChangeItem[]; allowed: ActionCategory[]; onDone: () => void }) {
  const s = suggestEntry(chosen);
  const [state, action, pending] = useActionState(logChangesAction, {});
  useEffect(() => {
    if (state.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="mt-4 grid gap-3 sm:grid-cols-[180px_160px_1fr_auto] sm:items-end">
      <input type="hidden" name="brand" value={brand} />
      {chosen.map((c) => (
        <input key={c.id} type="hidden" name="id" value={c.id} />
      ))}
      <label>
        <span className={labelClass}>Category</span>
        <select name="category" defaultValue={allowed.includes(s.category) ? s.category : allowed[0]} className={selectClass}>
          {ACTION_CATEGORIES.filter((c) => allowed.includes(c.value)).map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={labelClass}>Date</span>
        <input type="date" name="action_date" defaultValue={s.actionDate} className={inputClass} />
      </label>
      <label>
        <span className={labelClass}>What and why (edit the suggestion: add the reason)</span>
        <input name="description" defaultValue={`${s.description}. Why: `} maxLength={500} className={inputClass} required />
      </label>
      <button className={buttonClass.primary} disabled={pending}>
        {pending ? "Logging…" : "Log it"}
      </button>
      <div className="sm:col-span-4">
        <Status state={state} />
      </div>
    </form>
  );
}

function SkipForm({ brand, chosen, onDone }: { brand: string; chosen: ChangeItem[]; onDone: () => void }) {
  const [state, action, pending] = useActionState(skipChangesAction, {});
  useEffect(() => {
    if (state.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action} className="mt-4 grid gap-3 sm:grid-cols-[240px_1fr_auto] sm:items-end">
      <input type="hidden" name="brand" value={brand} />
      {chosen.map((c) => (
        <input key={c.id} type="hidden" name="id" value={c.id} />
      ))}
      <label>
        <span className={labelClass}>Why no Action Log entry?</span>
        <select name="reason" defaultValue="automation" className={selectClass}>
          {SKIP_REASONS.map((r) => (
            <option key={r} value={r}>
              {SKIP_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={labelClass}>Note (which rule or tool, what was undone)</span>
        <input name="note" maxLength={300} placeholder="e.g. Bid rule: +20% on targets under 15% ACOS" className={inputClass} />
      </label>
      <button className={buttonClass.secondary} disabled={pending}>
        {pending ? "Saving…" : "Mark not needed"}
      </button>
      <div className="sm:col-span-3">
        <Status state={state} />
      </div>
    </form>
  );
}

export function SyncNowForm({ brand }: { brand: string }) {
  const [state, action] = useActionState(syncChangesNow, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="brand" value={brand} />
      <PendingButton pendingText="Syncing…" className={cn(buttonClass.secondary, buttonClass.small)}>
        Sync now
      </PendingButton>
      <Status state={state} />
    </form>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AtSign, Bell, CheckCheck, Loader2, MessageSquare, Plus, Send, X } from "lucide-react";
import { createTask } from "@/app/meeting-actions";
import { addTaskComment, saveEmailPrefs } from "@/app/task-actions";
import { buttonClass, cn, inputClass, labelClass, selectClass } from "@/components/ui";
import type { TeamOption } from "@/lib/tasks/team";

// ── New task (My Tasks) ─────────────────────────────────────────────────

/**
 * Create a task on any brand you can see and assign it. The owner list follows the brand
 * picked (admins: everyone on the brand; brand managers: their team; others: themselves).
 */
export function NewTaskButton({ brands, me, defaultBrand }: { brands: Array<{ slug: string; name: string; team: TeamOption[] }>; me: string; defaultBrand?: string }) {
  const [open, setOpen] = useState(false);
  const [brand, setBrand] = useState(defaultBrand && brands.some((b) => b.slug === defaultBrand) ? defaultBrand : (brands[0]?.slug ?? ""));
  const [owner, setOwner] = useState(me);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [state, action, pending] = useActionState(createTask, {});
  const formRef = useRef<HTMLFormElement>(null);
  const team = brands.find((b) => b.slug === brand)?.team ?? [];

  useEffect(() => {
    if (!state.ok) return;
    formRef.current?.reset();
    setOwner(me);
  }, [state, me]);
  // Keep the owner valid when the brand changes.
  useEffect(() => {
    if (owner !== "" && owner !== "__other" && !team.some((p) => p.email === owner)) setOwner(team.some((p) => p.email === me) ? me : "");
  }, [brand, owner, team, me]);

  if (!brands.length) return null;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn(buttonClass.primary, "w-full sm:w-auto")}>
        <Plus className="size-4" /> New task
      </button>
    );

  const assignedTo = team.find((p) => p.email === owner);
  return (
    <div className="w-full rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-bold text-ink">New task</h2>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink" aria-label="Close">
          <X className="size-4" />
        </button>
      </div>
      <form ref={formRef} action={action} onSubmit={() => setSentTo(assignedTo && assignedTo.email !== me ? assignedTo.name : null)} className="grid gap-4 md:grid-cols-12">
        <label className="md:col-span-12">
          <span className={labelClass}>Task</span>
          <input name="title" required autoFocus placeholder="e.g. Cut broad match bids 15% on the gift set" className={inputClass} maxLength={300} />
        </label>
        <label className="md:col-span-4">
          <span className={labelClass}>Brand</span>
          <select name="brand" value={brand} onChange={(e) => setBrand(e.target.value)} className={selectClass}>
            {brands.map((b) => (
              <option key={b.slug} value={b.slug}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="md:col-span-4">
          <span className={labelClass}>Assign to</span>
          <select value={owner} onChange={(e) => setOwner(e.target.value)} className={selectClass}>
            {team.map((p) => (
              <option key={p.email} value={p.email}>
                {p.email === me ? `${p.name} (me)` : p.name} · {p.role}
              </option>
            ))}
            <option value="">Unassigned</option>
            {team.length > 1 && <option value="__other">Someone outside the team…</option>}
          </select>
          {owner === "__other" ? (
            <input name="owner" required placeholder="e.g. the client" className={cn(inputClass, "mt-2")} maxLength={120} />
          ) : (
            <input type="hidden" name="owner" value={owner} />
          )}
        </label>
        <label className="md:col-span-2">
          <span className={labelClass}>Due</span>
          <input type="date" name="due_date" className={inputClass} />
        </label>
        <label className="md:col-span-2">
          <span className={labelClass}>Priority</span>
          <select name="priority" defaultValue="medium" className={selectClass}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className="md:col-span-12">
          <span className={labelClass}>Details (optional)</span>
          <textarea name="detail" rows={2} className={cn(inputClass, "h-auto resize-y py-2.5")} maxLength={2000} />
        </label>
        <div className="flex flex-wrap items-center gap-3 md:col-span-12">
          <button className={buttonClass.primary} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            {pending ? "Assigning…" : assignedTo && assignedTo.email !== me ? `Assign to ${assignedTo.name}` : "Add task"}
          </button>
          {assignedTo && assignedTo.email !== me && <span className="text-xs text-muted">{assignedTo.name} gets an email and a notification.</span>}
          {state.error && <p className="text-xs font-semibold text-bad">{state.error}</p>}
          {state.ok && !pending && <p className="text-xs font-semibold text-good">Task added{sentTo ? ` and ${sentTo} notified` : ""}.</p>}
        </div>
      </form>
    </div>
  );
}

// ── Comments ────────────────────────────────────────────────────────────

/** Comment box with @mention suggestions. Ctrl/⌘ + Enter sends. */
export function CommentBox({ taskId, people }: { taskId: string; people: TeamOption[] }) {
  const [state, action, pending] = useActionState(addTaskComment, {});
  const [text, setText] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) setText("");
  }, [state]);

  const handle = (p: TeamOption) => p.email.split("@")[0];
  const matches =
    query === null
      ? []
      : people.filter((p) => handle(p).toLowerCase().startsWith(query.toLowerCase()) || p.name.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);

  function onChange(v: string) {
    setText(v);
    const caret = ref.current?.selectionStart ?? v.length;
    const m = v.slice(0, caret).match(/(?:^|[\s(,])@([a-z0-9._-]*)$/i);
    setQuery(m ? m[1] : null);
    setActive(0);
  }

  function pick(p: TeamOption) {
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([a-z0-9._-]*)$/i, `@${handle(p)} `);
    const next = before + text.slice(caret);
    setText(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  }

  return (
    <form ref={formRef} action={action} className="relative">
      <input type="hidden" name="task_id" value={taskId} />
      <div className="rounded-2xl border border-line bg-surface focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
        <textarea
          ref={ref}
          name="body"
          value={text}
          rows={3}
          maxLength={5000}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (matches.length) {
              if (e.key === "ArrowDown") return (e.preventDefault(), setActive((i) => (i + 1) % matches.length));
              if (e.key === "ArrowUp") return (e.preventDefault(), setActive((i) => (i - 1 + matches.length) % matches.length));
              if (e.key === "Enter" || e.key === "Tab") return (e.preventDefault(), pick(matches[active]));
              if (e.key === "Escape") return setQuery(null);
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) {
              e.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
          placeholder="Write an update or ask a question… type @ to mention a teammate"
          className="block w-full resize-y rounded-t-2xl bg-transparent px-4 pt-3 pb-2 text-sm leading-relaxed text-ink outline-none placeholder:text-faint"
        />
        <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2">
          <button
            type="button"
            onClick={() => {
              const caret = ref.current?.selectionStart ?? text.length;
              const pre = text.slice(0, caret);
              onChange(`${pre}${pre && !/\s$/.test(pre) ? " " : ""}@${text.slice(caret)}`);
              requestAnimationFrame(() => ref.current?.focus());
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted hover:bg-canvas hover:text-ink"
          >
            <AtSign className="size-3.5" /> Mention
          </button>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-faint sm:inline">Ctrl + Enter to send</span>
            <button className={cn(buttonClass.primary, buttonClass.small)} disabled={pending || !text.trim()}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              {pending ? "Sending…" : "Comment"}
            </button>
          </div>
        </div>
      </div>
      {matches.length > 0 && (
        <ul className="absolute bottom-full left-3 z-20 mb-1 w-72 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg" role="listbox">
          {matches.map((p, i) => (
            <li key={p.email}>
              <button
                type="button"
                onMouseDown={(e) => (e.preventDefault(), pick(p))}
                className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-sm", i === active ? "bg-brand-soft text-brand-ink" : "text-ink hover:bg-canvas")}
              >
                <span className="font-semibold">{p.name}</span>
                <span className="truncate text-xs text-muted">
                  @{handle(p)} · {p.role}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.error && <p className="mt-2 text-xs font-semibold text-bad">{state.error}</p>}
    </form>
  );
}

// ── Bell ────────────────────────────────────────────────────────────────

type Note = { id: string; kind: string; title: string; body: string | null; taskId: string | null; link: string | null; createdAt: string; read: boolean };

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * The notification bell. Polls every 30 seconds while the tab is visible, and right away when
 * you come back to the tab. `desktop` instances only run on wide screens, the other only on
 * narrow ones, so exactly one polls.
 */
export function NotificationBell({ desktop, inTopBar = false }: { desktop: boolean; inTopBar?: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Note[] | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setOn(mq.matches === desktop);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [desktop]);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/notifications", { cache: "no-store" });
      if (!r.ok) return;
      const d = (await r.json()) as { unread: number; items: Note[] };
      setUnread(d.unread);
      setItems(d.items);
    } catch {
      // Offline or a deploy in progress: the next poll catches up.
    }
  }, []);

  useEffect(() => {
    if (!on) return;
    void load();
    const t = window.setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [on, load]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  async function markRead(body: { ids: string[] } | { all: true }) {
    setItems((list) => list?.map((n) => ("all" in body || body.ids.includes(n.id) ? { ...n, read: true } : n)) ?? null);
    setUnread((u) => ("all" in body ? 0 : Math.max(0, u - body.ids.length)));
    try {
      await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      // Stays unread on the server; the next poll shows the real count.
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          void load();
        }}
        className="relative rounded-lg p-2 text-ink-2 hover:bg-surface hover:text-ink"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
      >
        <Bell className="size-5" strokeWidth={1.5} />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad px-1 text-[10px] leading-none font-bold text-white tabular">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open &&
        // In a portal: the sidebar is transformed and clips, which would trap a fixed panel.
        createPortal(
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} />
          <div
            className={cn(
              "fixed z-[61] flex max-h-[75vh] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl",
              desktop ? (inTopBar ? "top-[68px] right-4 w-[400px]" : "bottom-4 left-[256px] w-[400px]") : "inset-x-3 top-[68px]",
            )}
            role="dialog"
            aria-label="Notifications"
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-sm font-bold text-ink">Notifications</span>
              {unread > 0 && (
                <button type="button" onClick={() => void markRead({ all: true })} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-ink hover:underline">
                  <CheckCheck className="size-3.5" /> Mark all read
                </button>
              )}
            </div>
            <div className="overflow-y-auto">
              {items === null ? (
                <p className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" /> Loading
                </p>
              ) : items.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-muted">You're all caught up. Tasks assigned to you, replies and @mentions show up here.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {items.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!n.read) void markRead({ ids: [n.id] });
                          setOpen(false);
                          if (n.link?.startsWith("/")) router.push(n.link);
                          else if (n.taskId) router.push(`/tasks/${n.taskId}`);
                        }}
                        className={cn("flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas", !n.read && "bg-brand-soft/40")}
                      >
                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block text-sm leading-snug", n.read ? "text-ink-2" : "font-semibold text-ink")}>{n.title}</span>
                          {n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{n.body}</span>}
                          <span className="mt-1 block text-[11px] text-faint">{ago(n.createdAt)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Link href="/tasks?view=mine" onClick={() => setOpen(false)} className="border-t border-line px-4 py-2.5 text-center text-xs font-semibold text-brand-ink hover:bg-canvas">
              Open My Tasks
            </Link>
          </div>
        </>,
          document.body,
        )}
    </>
  );
}

// ── Email settings ──────────────────────────────────────────────────────

export function EmailPrefsForm({ instantEmail, dailyDigest, configured }: { instantEmail: boolean; dailyDigest: boolean; configured: boolean }) {
  const [state, action, pending] = useActionState(saveEmailPrefs, {});
  const box = "mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]";
  return (
    <form action={action} className="space-y-3 p-6">
      {!configured && <p className="rounded-lg bg-warn/10 px-3 py-2 text-xs font-semibold text-warn-ink">Email isn't set up yet, so for now these only show in the app (an admin adds the email settings).</p>}
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="instant_email" defaultChecked={instantEmail} className={box} />
        <span>
          <span className="font-semibold text-ink">Email me right away</span>
          <span className="block text-xs text-muted">When a task is assigned to me, someone comments on or @mentions me on a task, or a task I created is done.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="daily_digest" defaultChecked={dailyDigest} className={box} />
        <span>
          <span className="font-semibold text-ink">Morning digest</span>
          <span className="block text-xs text-muted">Before the work day starts: my overdue tasks and what's due today (only when there's something).</span>
        </span>
      </label>
      <div className="flex items-center gap-3">
        <button className={cn(buttonClass.secondary, buttonClass.small)} disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.error && <p className="text-xs font-semibold text-bad">{state.error}</p>}
        {state.message && <p className="text-xs font-semibold text-good">{state.message}</p>}
      </div>
    </form>
  );
}

/** Comment count chip for task rows. */
export function CommentCount({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="inline-flex items-center gap-1 text-faint" title={`${n} comment${n === 1 ? "" : "s"}`}>
      <MessageSquare className="size-3" /> {n}
    </span>
  );
}

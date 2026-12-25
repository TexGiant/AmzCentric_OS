"use client";

import Link from "next/link";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { AtSign, CalendarClock, ClipboardList, Loader2, Send, Sparkles, Video } from "lucide-react";
import { addTeamTranscript, removeTeamMeeting, saveTeamMeeting } from "@/app/board-actions";
import { Avatar, buttonClass, cn, inputClass, labelClass, selectClass } from "@/components/ui";

export type ChatPerson = { email: string; name: string; role: string };
export type ChatMessage = {
  id: string;
  author: string | null;
  kind: "message" | "meeting" | "summary" | "system";
  body: string;
  meta: Record<string, unknown>;
  createdAt: string;
};
type SummaryTask = { id: string; title: string; owner: string | null; brand: string };

const POLL_MS = 5_000;

function timeLabel(iso: string, tz: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...(sameDay ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" }).format(d);
}

/** Message text with @mentions highlighted and links clickable (rendered as text, never HTML). */
function Body({ text, handles }: { text: string; handles: Set<string> }) {
  const parts = text.split(/(https:\/\/[^\s]+|@[a-z0-9._-]+)/gi);
  return (
    <p className="text-sm leading-relaxed whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
      {parts.map((p, i) =>
        /^https:\/\//i.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-ink underline underline-offset-2">
            {p}
          </a>
        ) : p.startsWith("@") && handles.has(p.slice(1).toLowerCase().replace(/[.,]+$/, "")) ? (
          <span key={i} className="rounded bg-brand-soft px-1 font-semibold text-brand-ink">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </p>
  );
}

/**
 * The team chat: newest at the bottom, polled every few seconds while the tab is visible.
 * Enter sends, Shift + Enter makes a new line, @ suggests teammates.
 */
export function TeamChat({ teamId, me, people, initial, tz }: { teamId: string; me: string; people: ChatPerson[]; initial: ChatMessage[]; tz: string }) {
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const last = messages.at(-1)?.createdAt;

  const handle = (p: ChatPerson) => p.email.split("@")[0];
  const handles = new Set(people.flatMap((p) => [handle(p).toLowerCase(), p.email.toLowerCase()]));
  const name = (email: string | null) => (email ? (people.find((p) => p.email === email)?.name ?? email.split("@")[0]) : "AmzCentric OS");
  const others = people.filter((p) => p.email !== me);
  const matches = query === null ? [] : others.filter((p) => handle(p).toLowerCase().startsWith(query.toLowerCase()) || p.name.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);

  const merge = useCallback((items: ChatMessage[]) => {
    if (!items.length) return;
    setMessages((list) => {
      const seen = new Set(list.map((m) => m.id));
      const add = items.filter((m) => !seen.has(m.id));
      return add.length ? [...list, ...add].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : list;
    });
  }, []);

  useEffect(() => {
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/team/${teamId}/messages${last ? `?after=${encodeURIComponent(last)}` : ""}`, { cache: "no-store" });
        if (r.ok) merge(((await r.json()) as { items: ChatMessage[] }).items);
      } catch {
        // Offline for a moment: the next poll catches up.
      }
    };
    const t = window.setInterval(poll, POLL_MS);
    window.addEventListener("focus", poll);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", poll);
    };
  }, [teamId, last, merge]);

  // Stay pinned to the bottom unless they scrolled up to read.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const r = await fetch(`/api/team/${teamId}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
      const d = (await r.json()) as { item?: ChatMessage; error?: string };
      if (!r.ok || !d.item) throw new Error(d.error ?? "Could not send. Try again.");
      stick.current = true;
      merge([d.item]);
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Try again.");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function onChange(v: string) {
    setText(v);
    const caret = inputRef.current?.selectionStart ?? v.length;
    const m = v.slice(0, caret).match(/(?:^|[\s(,])@([a-z0-9._-]*)$/i);
    setQuery(m ? m[1] : null);
    setActive(0);
  }

  function pick(p: ChatPerson) {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([a-z0-9._-]*)$/i, `@${handle(p)} `);
    setText(before + text.slice(caret));
    setQuery(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  }

  return (
    <div className="flex h-[calc(100dvh-13rem)] min-h-[440px] flex-col lg:h-[calc(100dvh-11rem-var(--topbar,0px))]">
      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6"
      >
        {!messages.length && <p className="py-10 text-center text-sm text-muted">No messages yet. Say hello to the team.</p>}
        {messages.map((m) => {
          if (m.kind === "meeting") {
            const link = typeof m.meta.link === "string" ? m.meta.link : null;
            return (
              <div key={m.id} className="mx-auto max-w-md rounded-2xl border border-brand/40 bg-brand-soft/60 px-4 py-3 text-center">
                <p className="flex items-center justify-center gap-2 text-sm font-bold text-ink">
                  <Video className="size-4 text-brand-ink" /> {m.body.split(". Join here")[0]}
                </p>
                {link && (
                  <a href={link} target="_blank" rel="noopener noreferrer" className={cn(buttonClass.primary, buttonClass.small, "mt-2")}>
                    Join the meeting
                  </a>
                )}
                <p className="mt-1.5 text-[11px] text-muted">{timeLabel(m.createdAt, tz)}</p>
              </div>
            );
          }
          if (m.kind === "summary") {
            const tasks = Array.isArray(m.meta.tasks) ? (m.meta.tasks as SummaryTask[]) : [];
            const unfiled = Array.isArray(m.meta.unfiled) ? (m.meta.unfiled as string[]) : [];
            return (
              <div key={m.id} className="rounded-2xl border border-line bg-canvas px-4 py-4">
                <p className="mb-2 flex items-center gap-2 text-xs font-bold tracking-wide text-brand-ink uppercase">
                  <Sparkles className="size-3.5" /> Meeting summary{typeof m.meta.title === "string" ? ` · ${m.meta.title}` : ""}
                </p>
                <Body text={m.body} handles={handles} />
                {tasks.length > 0 && (
                  <>
                    <p className="mt-3 mb-1.5 text-xs font-bold text-ink">
                      {tasks.length} task{tasks.length === 1 ? "" : "s"} created
                    </p>
                    <ul className="space-y-1.5">
                      {tasks.map((t) => (
                        <li key={t.id} className="flex items-start gap-2 text-sm">
                          <ClipboardList className="mt-0.5 size-3.5 shrink-0 text-muted" />
                          <span className="min-w-0">
                            <Link href={`/tasks/${t.id}`} className="font-semibold text-ink hover:text-brand-ink hover:underline">
                              {t.title}
                            </Link>
                            <span className="text-xs text-muted">
                              {" "}
                              · {t.owner ?? "Unassigned"} · {t.brand}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {unfiled.length > 0 && (
                  <p className="mt-3 text-xs text-muted">
                    Not filed (no single brand): {unfiled.join("; ")}. Add these from My Tasks if needed.
                  </p>
                )}
                <p className="mt-2 text-[11px] text-faint">{timeLabel(m.createdAt, tz)}</p>
              </div>
            );
          }
          if (m.kind === "system")
            return (
              <p key={m.id} className="mx-auto max-w-lg text-center text-xs text-muted">
                {m.body} <span className="text-faint">· {timeLabel(m.createdAt, tz)}</span>
              </p>
            );
          const mine = m.author === me;
          return (
            <div key={m.id} className={cn("flex gap-3", mine && "flex-row-reverse")}>
              <Avatar email={m.author ?? "os"} tone={mine ? "gold" : "navy"} />
              <div className={cn("max-w-[80%] min-w-0 rounded-2xl border px-4 py-2.5", mine ? "rounded-tr-sm border-brand/30 bg-brand-soft/50" : "rounded-tl-sm border-line bg-canvas")}>
                <div className={cn("mb-0.5 flex flex-wrap items-baseline gap-x-2 text-xs", mine && "justify-end")}>
                  <span className="font-bold text-ink">{mine ? "You" : name(m.author)}</span>
                  <span className="text-faint">{timeLabel(m.createdAt, tz)}</span>
                </div>
                <Body text={m.body} handles={handles} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="relative border-t border-line p-3 sm:p-4">
        {matches.length > 0 && (
          <ul className="absolute bottom-full left-4 z-20 mb-1 w-72 max-w-[calc(100%-2rem)] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg" role="listbox">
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
        <div className="flex items-end gap-2 rounded-2xl border border-line bg-surface p-1.5 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          <button
            type="button"
            title="Mention someone"
            aria-label="Mention someone"
            onClick={() => {
              const caret = inputRef.current?.selectionStart ?? text.length;
              const pre = text.slice(0, caret);
              onChange(`${pre}${pre && !/\s$/.test(pre) ? " " : ""}@${text.slice(caret)}`);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className="grid size-9 shrink-0 place-items-center rounded-xl text-muted hover:bg-canvas hover:text-ink"
          >
            <AtSign className="size-4" />
          </button>
          <textarea
            ref={inputRef}
            value={text}
            rows={1}
            maxLength={4000}
            aria-label="Message"
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (matches.length) {
                if (e.key === "ArrowDown") return (e.preventDefault(), setActive((i) => (i + 1) % matches.length));
                if (e.key === "ArrowUp") return (e.preventDefault(), setActive((i) => (i - 1 + matches.length) % matches.length));
                if (e.key === "Enter" || e.key === "Tab") return (e.preventDefault(), pick(matches[active]));
                if (e.key === "Escape") return setQuery(null);
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Message the team… (@ to mention)"
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm leading-snug text-ink outline-none [field-sizing:content] placeholder:text-faint"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending || !text.trim()}
            aria-label="Send"
            className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand text-navy-900 transition-colors hover:bg-brand-hover disabled:opacity-40"
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </button>
        </div>
        {error && <p className="mt-1.5 text-xs font-semibold text-bad">{error}</p>}
      </div>
    </div>
  );
}

// ── Meeting settings ────────────────────────────────────────────────────

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type MeetingDefaults = {
  title: string;
  link: string;
  frequency: "daily" | "weekly";
  weekday: number;
  time: string;
  duration: number;
  remind: number;
};

export function MeetingForm({ teamId, d, exists, tz }: { teamId: string; d: MeetingDefaults; exists: boolean; tz: string }) {
  const [state, action, pending] = useActionState(saveTeamMeeting, {});
  const [removeState, remove, removing] = useActionState(removeTeamMeeting, {});
  const [frequency, setFrequency] = useState(d.frequency);
  return (
    <div className="space-y-3">
      <form action={action} className="grid grid-cols-2 gap-3">
        <input type="hidden" name="team_id" value={teamId} />
        <label className="col-span-2">
          <span className={labelClass}>Meeting link</span>
          <input name="link" type="url" required defaultValue={d.link} placeholder="https://meet.google.com/… or Zoom link" className={inputClass} />
        </label>
        <label>
          <span className={labelClass}>How often</span>
          <select name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as "daily" | "weekly")} className={selectClass}>
            <option value="weekly">Weekly</option>
            <option value="daily">Every work day</option>
          </select>
        </label>
        {frequency === "weekly" ? (
          <label>
            <span className={labelClass}>Day</span>
            <select name="weekday" defaultValue={d.weekday} className={selectClass}>
              {DAYS.map((x, i) => (
                <option key={x} value={i}>
                  {x}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span />
        )}
        <label>
          <span className={labelClass}>Time</span>
          <input type="time" name="time" required defaultValue={d.time} className={inputClass} />
        </label>
        <label>
          <span className={labelClass}>Length</span>
          <select name="duration" defaultValue={d.duration} className={selectClass}>
            {[15, 30, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} hour${m > 60 ? "s" : ""}`.replace("1.5 hours", "1½ hours")}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelClass}>Reminder</span>
          <select name="remind" defaultValue={d.remind} className={selectClass}>
            <option value={15}>15 min before</option>
            <option value={30}>30 min before</option>
            <option value={60}>1 hour before</option>
            <option value={120}>2 hours before</option>
          </select>
        </label>
        <label>
          <span className={labelClass}>Name</span>
          <input name="title" defaultValue={d.title} maxLength={80} className={inputClass} />
        </label>
        <p className="col-span-2 text-xs text-muted">Times are office time ({tz}, from Settings → HR). Saving emails everyone a calendar invite.</p>
        <div className="col-span-2 flex flex-wrap items-center gap-3">
          <button className={cn(buttonClass.primary, buttonClass.small)} disabled={pending}>
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarClock className="size-3.5" />}
            {pending ? "Saving…" : exists ? "Save changes" : "Set up meeting"}
          </button>
          {state.error && <p className="text-xs font-semibold text-bad">{state.error}</p>}
          {state.ok && !pending && <p className="text-xs font-semibold text-good">{state.message}</p>}
        </div>
      </form>
      {exists && (
        <form action={remove}>
          <input type="hidden" name="team_id" value={teamId} />
          <button className="text-xs font-semibold text-muted hover:text-bad" disabled={removing}>
            {removing ? "Removing…" : "Stop the recurring meeting"}
          </button>
          {removeState.error && <p className="mt-1 text-xs font-semibold text-bad">{removeState.error}</p>}
        </form>
      )}
    </div>
  );
}

// ── Transcript → tasks ──────────────────────────────────────────────────

export function TranscriptForm({ teamId, today, aiEnabled }: { teamId: string; today: string; aiEnabled: boolean }) {
  const [state, action, pending] = useActionState(addTeamTranscript, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);
  return (
    <form ref={formRef} action={action} className="grid grid-cols-2 gap-3">
      <input type="hidden" name="team_id" value={teamId} />
      <label>
        <span className={labelClass}>Meeting</span>
        <input name="title" defaultValue="Team meeting" maxLength={200} className={inputClass} />
      </label>
      <label>
        <span className={labelClass}>Date</span>
        <input type="date" name="meeting_date" required defaultValue={today} className={inputClass} />
      </label>
      <label className="col-span-2">
        <span className={labelClass}>Transcript</span>
        <textarea
          name="notes"
          required
          rows={6}
          placeholder={"Paste the MeetGeek transcript or summary here.\n\nSara: Ali, can you cut the broad bids on the gift set by Friday?\nAli: Yes, I'll do it tonight."}
          className={cn(inputClass, "h-auto min-h-[140px] resize-y py-2.5 leading-relaxed")}
        />
      </label>
      <div className="col-span-2 flex flex-wrap items-center gap-3">
        <button className={cn(buttonClass.primary, buttonClass.small)} disabled={pending}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {pending ? "Saving…" : aiEnabled ? "Create tasks from it" : "Save transcript"}
        </button>
        {state.error && <p className="text-xs font-semibold text-bad">{state.error}</p>}
        {state.ok && !pending && <p className="text-xs font-semibold text-good">{state.message}</p>}
      </div>
      {!aiEnabled && <p className="col-span-2 text-xs text-muted">Automatic tasks are off until an admin adds the Claude API key. The transcript still saves.</p>}
    </form>
  );
}

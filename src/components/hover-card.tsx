"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/components/ui";
import type { Tip } from "@/lib/funnel/tips";

const DOT = { ads: "bg-brand", organic: "bg-[#7c93b3]" };
const TONE = { good: "text-[#4ade80]", bad: "text-[#f87171]" };

/** The dark card itself, also used by the charts' own tooltips. */
export function TipCard({ tip }: { tip: Tip }) {
  return (
    <div className="w-max max-w-72 min-w-48 rounded-xl bg-navy-800 px-3.5 py-3 text-left text-xs font-normal text-[#c4cedb] shadow-[var(--shadow-overlay)]">
      <div className="font-bold text-white">{tip.title}</div>
      {tip.sub && <div className="mt-0.5">{tip.sub}</div>}
      {tip.lines.length > 0 && (
        <dl className="mt-2 space-y-1">
          {tip.lines.map((l) => (
            <div key={l.label} className="flex items-baseline justify-between gap-5">
              <dt className="flex items-center gap-1.5">
                {l.dot && <span className={cn("size-2 rounded-[2px]", DOT[l.dot])} aria-hidden />}
                {l.label}
              </dt>
              <dd className={cn("font-bold whitespace-nowrap tabular", l.tone ? TONE[l.tone] : "text-white")}>{l.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {tip.note && <p className={cn("leading-relaxed", tip.lines.length ? "mt-2 border-t border-white/15 pt-2" : "mt-1.5")}>{tip.note}</p>}
    </div>
  );
}

/**
 * Shows details while the pointer is over its children. `interactive` also opens it on keyboard focus
 * and on tap; leave it off inside links, where a tap should follow the link.
 */
export function HoverCard({ tip, interactive, label, className, style, children }: { tip: Tip; interactive?: boolean; label?: string; className?: string; style?: React.CSSProperties; children: React.ReactNode }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !card.current) return;
    const a = anchor.current.getBoundingClientRect();
    const c = card.current.getBoundingClientRect();
    const left = Math.min(Math.max(8, a.left + a.width / 2 - c.width / 2), document.documentElement.clientWidth - c.width - 8);
    const above = a.top - c.height - 10;
    const below = a.bottom + 10;
    // Above when it fits, else below, else pinned inside the window.
    setPos({ left, top: above >= 8 ? above : Math.max(8, Math.min(below, window.innerHeight - c.height - 8)) });
  }, [open, tip]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: PointerEvent) => !anchor.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("scroll", close, { passive: true, capture: true });
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span
      ref={anchor}
      data-part=""
      className={cn("block", interactive && "cursor-help rounded-lg", className)}
      style={style}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? "group" : undefined}
      aria-label={interactive ? (label ?? tip.title) : undefined}
      aria-describedby={open ? id : undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
      onClick={interactive ? () => setOpen(true) : undefined}
      onFocus={interactive ? () => setOpen(true) : undefined}
      onBlur={interactive ? () => setOpen(false) : undefined}
    >
      {children}
      {open &&
        createPortal(
          <div ref={card} id={id} role="tooltip" className="pointer-events-none fixed z-50" style={pos ?? { left: 0, top: 0, visibility: "hidden" }}>
            <TipCard tip={tip} />
          </div>,
          document.body,
        )}
    </span>
  );
}

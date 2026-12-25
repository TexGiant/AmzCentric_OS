"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, LayoutList, ScatterChart as ScatterIcon, Search, Table2 } from "lucide-react";
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, LabelList, ReferenceArea, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, type LabelProps } from "recharts";
import { MiniFunnel, RateVsBrand, stepPct } from "@/components/funnel-chart";
import { HoverCard, TipCard } from "@/components/hover-card";
import { Pill, buttonClass, cn, inputClass, segmentedClass, segmentedItemClass, selectClass } from "@/components/ui";
import { money, pct } from "@/lib/format";
import { STEP_PROBLEM, type Journey, type Leak, type StepKey } from "@/lib/funnel/rules";
import type { Tip } from "@/lib/funnel/tips";

export type RateCell = { step: StepKey; rate: number | null; brand: number | null; tip: Tip };
export type ExplorerRow = {
  asin: string;
  name: string;
  href: string;
  journey: Journey;
  leak: Leak | null;
  status: "attention" | "ok" | "low";
  click: RateCell;
  cart: RateCell | null;
  buy: RateCell;
  /** Purchases (or ad units) ÷ clicks, for the map. */
  conversion: number | null;
  sales: number;
  spend: number;
  acos: number | null;
  upsideSales: number | null;
  funnelTip: Tip;
  salesTip: Tip;
};

const STATUS = { attention: "Needs attention", ok: "On track", low: "Not enough data" } as const;
type Sort = "sales" | "upside" | "click" | "buy" | "name";
type View = "list" | "map" | "table";
const PAGE = 25;

const initials = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** Every product, as funnels to scan, a click-vs-conversion map, or the full table. Products open in a new tab. */
export function FunnelExplorer({ rows, brand, salesLabel, table }: { rows: ExplorerRow[]; brand: { mode: Journey["mode"]; click: number | null; conversion: number | null }; salesLabel: string; table: React.ReactNode }) {
  const [view, setView] = useState<View>("list");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | ExplorerRow["status"]>("all");
  const [sort, setSort] = useState<Sort>("sales");
  const [limit, setLimit] = useState(PAGE);

  const count = (s: ExplorerRow["status"]) => rows.filter((r) => r.status === s).length;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const val = (r: ExplorerRow) => (sort === "sales" ? r.sales : sort === "upside" ? r.upsideSales : sort === "click" ? r.click.rate : r.buy.rate) ?? -1;
    return rows
      .filter((r) => (status === "all" || r.status === status) && (!needle || `${r.name} ${r.asin}`.toLowerCase().includes(needle)))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : val(b) - val(a)));
  }, [rows, q, status, sort]);
  const maxSales = Math.max(1, ...rows.map((r) => r.sales));

  const views: Array<[View, string, React.ReactNode]> = [
    ["list", "Funnels", <LayoutList key="i" className="size-3.5" />],
    ["map", "Map", <ScatterIcon key="i" className="size-3.5" />],
    ["table", "Table", <Table2 key="i" className="size-3.5" />],
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div>
          <h2 className="text-[16px] font-bold text-ink">All products</h2>
          <p className="mt-0.5 text-xs text-muted">Click a product to open its funnel in a new tab.</p>
        </div>
        <div className={segmentedClass} role="group" aria-label="View">
          {views.map(([v, label, icon]) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn(segmentedItemClass(view === v), "gap-1.5")}>
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === "table" ? (
        table
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-3.5">
            <label className="relative w-full sm:w-64">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" strokeWidth={1.5} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product or ASIN" aria-label="Search products" className={cn(inputClass, "pl-9")} />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status">
              {(["all", "attention", "ok", "low"] as const)
                .filter((s) => s === "all" || count(s) > 0)
                .map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={status === s}
                    onClick={() => setStatus(s)}
                    className={cn("h-8 rounded-pill border px-3 text-xs font-semibold transition-colors", status === s ? "border-navy-800 bg-navy-800 text-white" : "border-line-strong text-ink-2 hover:border-brand")}
                  >
                    {s === "all" ? "All" : STATUS[s]} {s === "all" ? rows.length : count(s)}
                  </button>
                ))}
            </div>
            {view === "list" && (
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by" className={cn(selectClass, "w-full sm:ml-auto sm:w-52")}>
                <option value="sales">Highest sales</option>
                <option value="upside">Biggest opportunity</option>
                <option value="click">Best click rate</option>
                <option value="buy">Best purchase rate</option>
                <option value="name">Name A–Z</option>
              </select>
            )}
          </div>
          {shown.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted">{rows.length ? "No products match." : "No products with data in this period."}</div>
          ) : view === "map" ? (
            <ProductMap rows={shown} brand={brand} salesLabel={salesLabel} />
          ) : (
            <>
              <ul className="divide-y divide-line">
                {shown.slice(0, limit).map((r) => (
                  <li key={r.asin}>
                    <ProductRow r={r} maxSales={maxSales} salesLabel={salesLabel} />
                  </li>
                ))}
              </ul>
              {shown.length > limit && (
                <div className="flex items-center justify-between border-t border-line px-6 py-3.5">
                  <span className="text-xs text-muted">
                    Showing {limit} of {shown.length}
                  </span>
                  <button type="button" onClick={() => setLimit(shown.length)} className={cn(buttonClass.ghost, buttonClass.small, "text-brand-ink")}>
                    Show all
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function ProductRow({ r, maxSales, salesLabel }: { r: ExplorerRow; maxSales: number; salesLabel: string }) {
  return (
    <a
      href={r.href}
      target="_blank"
      rel="noopener"
      className="group flex flex-col gap-4 px-6 py-4 transition-colors hover:bg-canvas focus-visible:relative md:grid md:grid-cols-[minmax(0,1fr)_148px] md:items-center md:gap-x-8 xl:grid-cols-[minmax(0,1.5fr)_148px_minmax(0,1.9fr)_minmax(0,1fr)_190px_20px] xl:gap-6"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-gold-100 font-display text-sm font-bold text-gold-800" aria-hidden>
          {initials(r.name)}
        </span>
        <span className="min-w-0">
          <span className="line-clamp-2 font-bold text-ink group-hover:underline group-hover:underline-offset-[3px]">{r.name}</span>
          <span className="block text-xs text-muted">{r.asin}</span>
        </span>
        <ArrowUpRight className="ml-auto size-4 shrink-0 text-muted md:hidden" aria-hidden />
      </span>
      <HoverCard tip={r.funnelTip} className="w-fit">
        <MiniFunnel journey={r.journey} leak={r.leak} />
      </HoverCard>
      <span className={cn("grid gap-4", r.cart ? "grid-cols-3" : "grid-cols-2")}>
        <Rate label="Click" cell={r.click} leak={r.leak} />
        {r.cart && <Rate label="Add to cart" cell={r.cart} leak={r.leak} />}
        <Rate label="Purchase" cell={r.buy} leak={r.leak} />
      </span>
      <HoverCard tip={r.salesTip}>
        <span className="block text-xs text-muted">{salesLabel}</span>
        <span className="block text-sm font-bold text-ink tabular">{money(r.sales)}</span>
        <span className="mt-2 block h-2" aria-hidden>
          <span className="block h-full rounded-r-[4px] bg-navy-800" style={{ width: `${Math.max(1, (r.sales / maxSales) * 100)}%` }} />
        </span>
      </HoverCard>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 xl:flex-col xl:items-start">
        <Pill tone={r.status === "attention" ? "bad" : r.status === "ok" ? "good" : "neutral"} dot>
          {r.leak ? STEP_PROBLEM[r.leak.step].title : STATUS[r.status]}
        </Pill>
        {r.upsideSales != null && <span className="text-xs text-muted">Could add about {money(r.upsideSales, 0)}</span>}
      </span>
      <ArrowUpRight className="hidden size-4 text-faint transition-colors group-hover:text-brand-ink xl:block" aria-hidden />
      <span className="sr-only">Opens in a new tab</span>
    </a>
  );
}

function Rate({ label, cell, leak }: { label: string; cell: RateCell; leak: Leak | null }) {
  return (
    <HoverCard tip={cell.tip} className="min-w-0">
      <span className="block truncate text-xs text-muted">{label}</span>
      <span className="block text-sm font-bold text-ink tabular">{stepPct(cell.step, cell.rate)}</span>
      <span className="mt-2 block">
        <RateVsBrand rate={cell.rate} brand={cell.brand} weak={leak?.step === cell.step} />
      </span>
    </HoverCard>
  );
}

const AXIS = { fontSize: 11, fill: "#64748b", fontFamily: "var(--font-manrope)" };
type Point = { x: number; y: number; z: number; row: ExplorerRow; name: string };
type Size = "sales" | "spend" | "upside";
const NAMED = 6;

/** Four corners around the brand's averages: where a product sits says what kind of work it needs. */
function ProductMap({ rows, brand, salesLabel }: { rows: ExplorerRow[]; brand: { mode: Journey["mode"]; click: number | null; conversion: number | null }; salesLabel: string }) {
  const [size, setSize] = useState<Size>("sales");
  const sizes: Array<[Size, string]> = [
    ["sales", salesLabel],
    ["spend", "Ad spend"],
    ["upside", "Opportunity"],
  ];
  const sizeOf = (r: ExplorerRow) => Math.max(0, size === "sales" ? r.sales : size === "spend" ? r.spend : (r.upsideSales ?? 0));
  // Ad rates and all-search rates aren't comparable, so only products measured like the brand are plotted.
  const plotted = rows.filter((r) => r.journey.mode === brand.mode && r.click.rate != null && r.conversion != null);
  // Naming every bubble would overlap: name the biggest, the rest on hover.
  const named = new Set([...plotted].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, NAMED).map((r) => r.asin));
  const points: Point[] = plotted.map((r) => ({ x: r.click.rate!, y: r.conversion!, z: sizeOf(r), row: r, name: named.has(r.asin) ? (r.name.length > 24 ? `${r.name.slice(0, 23)}…` : r.name) : "" }));
  const left = rows.length - points.length;
  const top = (vals: number[], avg: number | null) => Math.max(...vals, (avg ?? 0) * 1.6, 0.0001) * 1.15;
  const xMax = top(points.map((p) => p.x), brand.click);
  const yMax = top(points.map((p) => p.y), brand.conversion);
  const groups = [
    { name: STATUS.attention, color: "#dc2626", data: points.filter((p) => p.row.status === "attention") },
    { name: "Other products", color: "#2d527e", data: points.filter((p) => p.row.status !== "attention") },
  ];
  const corner = "pointer-events-none absolute z-10 max-w-40 text-xs leading-snug text-muted [&>b]:block [&>b]:text-ink";
  return (
    <div className="px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-muted">
        <div className="flex flex-wrap items-center gap-2">
          Bubble size
          <div className={segmentedClass} role="group" aria-label="Bubble size">
            {sizes.map(([k, label]) => (
              <button key={k} type="button" aria-pressed={size === k} onClick={() => setSize(k)} className={segmentedItemClass(size === k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <span className="flex gap-4">
          {groups.map((g) => (
            <span key={g.name} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: g.color }} />
              {g.name}
            </span>
          ))}
        </span>
      </div>
      <div className="relative mt-4 h-[480px]">
        <span className={cn(corner, "top-3 left-16")}>
          <b>Hidden gems</b>Sell well, few click. Improve image and title.
        </span>
        <span className={cn(corner, "top-3 right-4 text-right")}>
          <b>Winners</b>Send them more traffic.
        </span>
        <span className={cn(corner, "bottom-14 left-16")}>
          <b>Rethink</b>Weak on both.
        </span>
        <span className={cn(corner, "right-4 bottom-14 text-right")}>
          <b>Leaky pages</b>Clicked, few buy. Fix price, page or targeting.
        </span>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 4, right: 4, bottom: 18, left: 8 }}>
            {brand.click != null && brand.conversion != null && (
              <>
                <ReferenceArea x1={brand.click} x2={xMax} y1={brand.conversion} y2={yMax} fill="#16a34a" fillOpacity={0.06} />
                <ReferenceArea x1={0} x2={brand.click} y1={brand.conversion} y2={yMax} fill="#f8a42e" fillOpacity={0.08} />
                <ReferenceArea x1={brand.click} x2={xMax} y1={0} y2={brand.conversion} fill="#f8a42e" fillOpacity={0.08} />
                <ReferenceArea x1={0} x2={brand.click} y1={0} y2={brand.conversion} fill="#dc2626" fillOpacity={0.05} />
              </>
            )}
            <XAxis type="number" dataKey="x" domain={[0, xMax]} tickFormatter={(v: number) => pct(v, 2)} tick={AXIS} axisLine={false} tickLine={false} label={{ value: "Click rate: more shoppers click →", position: "insideBottom", offset: -12, fontSize: 11, fill: "#64748b" }} />
            <YAxis type="number" dataKey="y" domain={[0, yMax]} tickFormatter={(v: number) => pct(v, 0)} tick={AXIS} axisLine={false} tickLine={false} width={48} label={{ value: "Clicks that buy →", angle: -90, position: "insideLeft", offset: 0, fontSize: 11, fill: "#64748b" }} />
            <ZAxis type="number" dataKey="z" domain={[0, "dataMax"]} range={[90, 1400]} />
            {brand.click != null && <ReferenceLine x={brand.click} stroke="#334155" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Brand ${pct(brand.click, 2)}`, position: "insideTopLeft", fontSize: 11, fill: "#334155" }} />}
            {brand.conversion != null && <ReferenceLine y={brand.conversion} stroke="#334155" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Brand ${pct(brand.conversion)}`, position: "insideBottomRight", fontSize: 11, fill: "#334155" }} />}
            <Tooltip cursor={false} wrapperStyle={{ zIndex: 20 }} content={<MapTooltip salesLabel={salesLabel} brand={brand} />} />
            {groups.map((g) => (
              <Scatter
                key={g.name}
                name={g.name}
                data={g.data}
                fill={g.color}
                fillOpacity={0.8}
                stroke="#ffffff"
                strokeWidth={2}
                className="cursor-pointer"
                onClick={(p) => {
                  const row = (p as unknown as { payload?: Point }).payload?.row;
                  if (row) window.open(row.href, "_blank", "noopener");
                }}
              >
                <LabelList dataKey="name" content={BubbleName} />
              </Scatter>
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      {left > 0 && <p className="mt-2 text-xs text-muted">{left} {left === 1 ? "product has" : "products have"} too little data to place here. See the Funnels view.</p>}
    </div>
  );
}

/** The name on one line under its bubble (the default label wraps to the bubble's width). */
function BubbleName({ x, y, width, height, value }: LabelProps) {
  if (!value) return null;
  return (
    <text x={Number(x) + Number(width) / 2} y={Number(y) + Number(height) + 14} textAnchor="middle" fontSize={11} fontWeight={700} fill="#334155" pointerEvents="none">
      {value}
    </text>
  );
}

function MapTooltip({ active, payload, salesLabel, brand }: { active?: boolean; payload?: Array<{ payload?: Point }>; salesLabel: string; brand: { click: number | null; conversion: number | null } }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const r = p.row;
  const vs = (v: number, avg: number | null) => (avg ? ` (${v >= avg ? "+" : "−"}${Math.abs((v / avg - 1) * 100).toFixed(0)}% vs brand)` : "");
  return (
    <TipCard
      tip={{
        title: r.name,
        sub: r.leak ? STEP_PROBLEM[r.leak.step].title : STATUS[r.status],
        lines: [
          { label: "Click rate", value: `${pct(p.x, 2)}${vs(p.x, brand.click)}` },
          { label: "Clicks that buy", value: `${pct(p.y)}${vs(p.y, brand.conversion)}` },
          { label: salesLabel, value: money(r.sales) },
          { label: "Ad spend", value: money(r.spend) },
          { label: "ACOS", value: pct(r.acos) },
          ...(r.upsideSales != null ? [{ label: "Could add about", value: money(r.upsideSales, 0) }] : []),
        ],
        note: "Click to open its funnel.",
      }}
    />
  );
}

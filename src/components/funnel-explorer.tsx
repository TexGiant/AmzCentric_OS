"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, LayoutList, ScatterChart as ScatterIcon, Search, Table2 } from "lucide-react";
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { MiniFunnel, RateVsBrand, stepPct } from "@/components/funnel-chart";
import { Pill, buttonClass, cn, inputClass, segmentedClass, segmentedItemClass, selectClass } from "@/components/ui";
import { money, pct } from "@/lib/format";
import { STEP_PROBLEM, type Journey, type Leak, type StepKey } from "@/lib/funnel/rules";

export type RateCell = { step: StepKey; rate: number | null; brand: number | null };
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
  upsideSales: number | null;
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
      <MiniFunnel journey={r.journey} leak={r.leak} />
      <span className={cn("grid gap-4", r.cart ? "grid-cols-3" : "grid-cols-2")}>
        <Rate label="Click" cell={r.click} leak={r.leak} />
        {r.cart && <Rate label="Add to cart" cell={r.cart} leak={r.leak} />}
        <Rate label="Purchase" cell={r.buy} leak={r.leak} />
      </span>
      <span className="block">
        <span className="block text-xs text-muted">{salesLabel}</span>
        <span className="block text-sm font-bold text-ink tabular">{money(r.sales)}</span>
        <span className="mt-2 block h-2" aria-hidden>
          <span className="block h-full rounded-r-[4px] bg-navy-800" style={{ width: `${Math.max(1, (r.sales / maxSales) * 100)}%` }} />
        </span>
      </span>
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
    <span className="block min-w-0">
      <span className="block truncate text-xs text-muted">{label}</span>
      <span className="block text-sm font-bold text-ink tabular">{stepPct(cell.step, cell.rate)}</span>
      <span className="mt-2 block" title={cell.brand == null ? undefined : `Brand average ${stepPct(cell.step, cell.brand)}`}>
        <RateVsBrand rate={cell.rate} brand={cell.brand} weak={leak?.step === cell.step} />
      </span>
    </span>
  );
}

const AXIS = { fontSize: 11, fill: "#64748b", fontFamily: "var(--font-manrope)" };
type Point = { x: number; y: number; z: number; row: ExplorerRow };

function ProductMap({ rows, brand, salesLabel }: { rows: ExplorerRow[]; brand: { mode: Journey["mode"]; click: number | null; conversion: number | null }; salesLabel: string }) {
  // Ad rates and all-search rates aren't comparable, so only products measured like the brand are plotted.
  const points: Point[] = rows.flatMap((r) => (r.journey.mode === brand.mode && r.click.rate != null && r.conversion != null ? [{ x: r.click.rate, y: r.conversion, z: Math.max(r.sales, 0), row: r }] : []));
  const left = rows.length - points.length;
  const top = (vals: number[], avg: number | null) => Math.max(...vals, (avg ?? 0) * 1.6, 0.0001) * 1.12;
  const xMax = top(points.map((p) => p.x), brand.click);
  const yMax = top(points.map((p) => p.y), brand.conversion);
  const groups = [
    { name: STATUS.attention, color: "#dc2626", data: points.filter((p) => p.row.status === "attention") },
    { name: "Other products", color: "#2d527e", data: points.filter((p) => p.row.status !== "attention") },
  ];
  const corner = "pointer-events-none absolute z-10 rounded-lg bg-surface/80 px-2 py-1 text-xs font-bold text-muted";
  return (
    <div className="px-6 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-muted">
        <span>Up = more clicks turn into purchases · Right = more shoppers click · Bigger bubble = more {salesLabel.toLowerCase()}</span>
        <span className="flex gap-4">
          {groups.map((g) => (
            <span key={g.name} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: g.color }} />
              {g.name}
            </span>
          ))}
        </span>
      </div>
      <div className="relative mt-3 h-[420px]">
        <span className={cn(corner, "top-3 left-14")}>Sells well, few click</span>
        <span className={cn(corner, "top-3 right-3")}>Winners</span>
        <span className={cn(corner, "bottom-10 left-14")}>Weak on both</span>
        <span className={cn(corner, "right-3 bottom-10")}>Clicked, few buy</span>
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="rgba(0,15,34,0.08)" />
            <XAxis type="number" dataKey="x" domain={[0, xMax]} tickFormatter={(v: number) => pct(v, 2)} tick={AXIS} axisLine={false} tickLine={false} />
            <YAxis type="number" dataKey="y" domain={[0, yMax]} tickFormatter={(v: number) => pct(v, 0)} tick={AXIS} axisLine={false} tickLine={false} width={48} />
            <ZAxis type="number" dataKey="z" range={[90, 900]} />
            {brand.click != null && <ReferenceLine x={brand.click} stroke="#334155" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Brand ${pct(brand.click, 2)}`, position: "insideTopLeft", fontSize: 11, fill: "#334155" }} />}
            {brand.conversion != null && <ReferenceLine y={brand.conversion} stroke="#334155" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `Brand ${pct(brand.conversion)}`, position: "insideBottomRight", fontSize: 11, fill: "#334155" }} />}
            <Tooltip cursor={false} content={<MapTooltip salesLabel={salesLabel} />} />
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
              />
            ))}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      {left > 0 && <p className="mt-2 text-xs text-muted">{left} {left === 1 ? "product has" : "products have"} too little data to place here. See the Funnels view.</p>}
    </div>
  );
}

function MapTooltip({ active, payload, salesLabel }: { active?: boolean; payload?: Array<{ payload?: Point }>; salesLabel: string }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const lines: Array<[string, string]> = [
    ["Click rate", pct(p.x, 2)],
    ["Clicks that buy", pct(p.y)],
    [salesLabel, money(p.z)],
  ];
  return (
    <div className="min-w-44 rounded-lg bg-navy-800 px-3 py-2.5 text-xs text-[#c4cedb] shadow-[var(--shadow-overlay)]">
      <div className="font-bold text-white">{p.row.name}</div>
      <div className="mb-1.5">{p.row.leak ? STEP_PROBLEM[p.row.leak.step].title : STATUS[p.row.status]}</div>
      {lines.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 py-0.5">
          <span>{k}</span>
          <span className="font-bold text-white tabular">{v}</span>
        </div>
      ))}
      <div className="mt-1.5">Click to open</div>
    </div>
  );
}

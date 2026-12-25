"use client";

import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const AXIS = { fontSize: 11, fill: "#64748b", fontFamily: "var(--font-manrope)" };
const GRID = "rgba(0,15,34,0.08)";
const NAVY = "#000f22";
const GOLD = "#f8a42e";
/** Organic sales, next to navy ad sales. */
export const ORGANIC = "#4a7fb8";
const CURSOR = { fill: "rgba(248,164,46,0.08)" };

const money = (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`);
const shortDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

type TooltipRow = { name?: string | number; value?: number | string; color?: string; dataKey?: string | number };

function ChartTooltip({
  active,
  payload,
  label,
  labelFormat,
  valueFormat,
  detail,
}: {
  active?: boolean;
  payload?: TooltipRow[];
  label?: string | number;
  labelFormat?: (l: string) => string;
  valueFormat: (key: string, v: number) => string;
  /** An extra line under the values, e.g. the counts behind a rate. */
  detail?: (l: string) => string | undefined;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-40 rounded-lg bg-navy-800 px-3 py-2.5 text-xs text-[#c4cedb] shadow-[var(--shadow-overlay)]">
      <div className="mb-1.5 font-bold text-white">{labelFormat ? labelFormat(String(label)) : label}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center gap-2 py-0.5">
          <span className="size-2 rounded-full ring-1 ring-white/30" style={{ background: p.color === NAVY ? "#7c93b3" : p.color }} />
          <span className="flex-1">{p.name}</span>
          <span className="font-bold text-white tabular">{valueFormat(String(p.dataKey), Number(p.value))}</span>
        </div>
      ))}
      {detail?.(String(label)) && <div className="mt-1.5 border-t border-white/15 pt-1.5">{detail(String(label))}</div>}
    </div>
  );
}

export function Legend({ items }: { items: Array<{ label: string; color: string; dashed?: boolean }> }) {
  return (
    <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={i.dashed ? { borderTop: `2px dashed ${i.color}`, height: 0, width: 12, borderRadius: 0 } : { background: i.color }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Sales area + spend bars over time, on one dollar scale. `split` stacks ad and organic sales, so the top edge is the
 * total; otherwise one sales series, blue when it is organic.
 */
export function SalesSpendChart({
  data,
  salesLabel = "Ad sales",
  organic = false,
  split = false,
  markers = [],
}: {
  data: Array<{ date: string; sales: number | null; cost: number; organic?: number | null }>;
  salesLabel?: string;
  organic?: boolean;
  split?: boolean;
  markers?: Array<{ date: string; label: string }>;
}) {
  const color = organic ? ORGANIC : NAVY;
  const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const total = (d: string) => {
    const p = data.find((x) => x.date === d);
    return p?.organic == null || p.sales == null ? undefined : `Total sales ${usd(p.sales + p.organic)}`;
  };
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.12} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
          <YAxis yAxisId="s" tickFormatter={money} tick={AXIS} axisLine={false} tickLine={false} width={48} />
          <Tooltip
            cursor={CURSOR}
            content={<ChartTooltip labelFormat={shortDate} valueFormat={(_, v) => usd(v)} detail={split ? total : undefined} />}
          />
          <Bar yAxisId="s" dataKey="cost" name="Ad spend" fill={GOLD} radius={[4, 4, 0, 0]} maxBarSize={14} />
          <Area
            yAxisId="s"
            dataKey="sales"
            stackId={split ? "sales" : undefined}
            name={split ? "Ad sales" : salesLabel}
            type="monotone"
            stroke={color}
            strokeWidth={2.25}
            fill={split ? NAVY : "url(#salesFill)"}
            fillOpacity={split ? 0.18 : 1}
          />
          {split && (
            <Area yAxisId="s" dataKey="organic" stackId="sales" name="Organic sales" type="monotone" stroke={ORGANIC} strokeWidth={2.25} fill={ORGANIC} fillOpacity={0.18} />
          )}
          {markers.map((m) => (
            <ReferenceLine
              key={m.date + m.label}
              yAxisId="s"
              x={m.date}
              stroke="#d4830f"
              strokeDasharray="3 3"
              label={{ value: m.label, position: "insideTopLeft", fontSize: 10, fontWeight: 700, fill: "#b06a0c" }}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** ACOS / TACOS / CVR lines over time (percent axis). */
export function RatioChart({
  data,
  series,
  markers = [],
}: {
  data: Array<Record<string, number | string | null>>;
  series: Array<{ key: string; label: string; color: string }>;
  markers?: Array<{ date: string; label: string }>;
}) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
          <YAxis tickFormatter={(v: number) => `${Math.round(v * 100)}%`} tick={AXIS} axisLine={false} tickLine={false} width={40} />
          <Tooltip content={<ChartTooltip labelFormat={shortDate} valueFormat={(_, v) => `${(v * 100).toFixed(1)}%`} />} />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} type="monotone" connectNulls />
          ))}
          {markers.map((m) => (
            <ReferenceLine key={m.date + m.label} x={m.date} stroke="#d4830f" strokeDasharray="3 3" />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Hourly bars for one day plus the trailing 7-day average line. */
export function HourlyChart({ data, salesLabel = "Ad sales", organic = false }: { data: Array<{ hour: number; cost: number; sales: number | null; avgSales: number | null }>; salesLabel?: string; organic?: boolean }) {
  const hourLabel = (h: number | string) => {
    const n = Number(h);
    return n === 0 ? "12a" : n < 12 ? `${n}a` : n === 12 ? "12p" : `${n - 12}p`;
  };
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="hour" tickFormatter={hourLabel} tick={AXIS} axisLine={false} tickLine={false} interval={1} />
          <YAxis tickFormatter={money} tick={AXIS} axisLine={false} tickLine={false} width={44} />
          <Tooltip
            cursor={CURSOR}
            content={<ChartTooltip labelFormat={(l) => hourLabel(l)} valueFormat={(_, v) => `$${v.toFixed(2)}`} />}
          />
          <Bar dataKey="sales" name={salesLabel} fill={organic ? ORGANIC : NAVY} radius={[4, 4, 0, 0]} maxBarSize={16} />
          <Bar dataKey="cost" name="Spend" fill={GOLD} radius={[4, 4, 0, 0]} maxBarSize={16} />
          <Line dataKey="avgSales" name={`7-day avg ${salesLabel.toLowerCase()}`} stroke="#2d527e" strokeDasharray="4 3" strokeWidth={1.5} dot={false} type="monotone" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Cumulative actual vs straight-line target across the month. */
export function PaceChart({ data }: { data: Array<{ date: string; actual: number | null; target: number; projected: number | null }> }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="paceFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={GOLD} stopOpacity={0.35} />
              <stop offset="100%" stopColor={NAVY} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
          <YAxis tickFormatter={money} tick={AXIS} axisLine={false} tickLine={false} width={52} />
          <Tooltip content={<ChartTooltip labelFormat={shortDate} valueFormat={(_, v) => `$${Math.round(v).toLocaleString("en-US")}`} />} />
          <Line dataKey="target" name="Target pace" stroke={GOLD} strokeDasharray="4 4" strokeWidth={1.5} dot={false} />
          <Area dataKey="actual" name="Actual" stroke={NAVY} strokeWidth={2.25} fill="url(#paceFill)" connectNulls={false} />
          <Line dataKey="projected" name="Projected" stroke={NAVY} strokeDasharray="2 4" strokeWidth={2} dot={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Clicks by hour (bars) with orders (line, right axis) and the trailing 7-day average clicks. */
export function HourlyClicksChart({ data }: { data: Array<{ hour: number; clicks: number; orders: number; avgClicks: number }> }) {
  const hourLabel = (h: number | string) => {
    const n = Number(h);
    return n === 0 ? "12a" : n < 12 ? `${n}a` : n === 12 ? "12p" : `${n - 12}p`;
  };
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="hour" tickFormatter={hourLabel} tick={AXIS} axisLine={false} tickLine={false} interval={1} />
          <YAxis yAxisId="c" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={36} />
          <YAxis yAxisId="o" orientation="right" allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} width={28} />
          <Tooltip
            cursor={CURSOR}
            content={<ChartTooltip labelFormat={(l) => hourLabel(l)} valueFormat={(k, v) => (k === "avgClicks" ? v.toFixed(1) : String(Math.round(v)))} />}
          />
          <Bar yAxisId="c" dataKey="clicks" name="Clicks" fill="#2d527e" radius={[4, 4, 0, 0]} maxBarSize={16} />
          <Line yAxisId="c" dataKey="avgClicks" name="7-day avg clicks" stroke="#94a3b8" strokeDasharray="4 3" strokeWidth={1.5} dot={false} type="monotone" />
          <Line yAxisId="o" dataKey="orders" name="Orders" stroke={GOLD} strokeWidth={2.25} dot={{ r: 2.5, fill: GOLD }} type="monotone" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One product's rate over time next to the brand's (each point covers `date` to `to`). */
export function RateTrendChart({ data, digits }: { data: Array<{ date: string; to: string; product: number | null; brand: number | null; detail: string }>; digits: number }) {
  const span = (d: string) => {
    const to = data.find((x) => x.date === d)?.to;
    return to && to !== d ? `${shortDate(d)} – ${shortDate(to)}` : shortDate(d);
  };
  return (
    <>
      <div className="px-2 pb-2">
        <Legend items={[{ label: "This product", color: "#2d527e" }, { label: "Brand average", color: "#94a3b8", dashed: true }]} />
      </div>
      <div className="h-56 w-full">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={AXIS} axisLine={false} tickLine={false} minTickGap={28} />
            <YAxis domain={[0, "auto"]} tickFormatter={(v: number) => `${(v * 100).toFixed(digits)}%`} tick={AXIS} axisLine={false} tickLine={false} width={50} />
            <Tooltip content={<ChartTooltip labelFormat={span} valueFormat={(_, v) => `${(v * 100).toFixed(digits)}%`} detail={(d) => data.find((x) => x.date === d)?.detail} />} />
            <Line dataKey="brand" name="Brand average" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="6 4" dot={false} type="linear" />
            <Line dataKey="product" name="This product" stroke="#2d527e" strokeWidth={2} dot={{ r: 4, fill: "#2d527e", stroke: "#fff", strokeWidth: 2 }} type="linear" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

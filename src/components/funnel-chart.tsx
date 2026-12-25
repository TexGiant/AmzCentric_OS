import { useId } from "react";
import { Hourglass } from "lucide-react";
import { HoverCard } from "@/components/hover-card";
import { cn } from "@/components/ui";
import { money, pct } from "@/lib/format";
import { STEP_LABELS, journeyHeights, type Funnel, type Journey, type JourneyStage, type Leak, type StepKey } from "@/lib/funnel/rules";
import { bigNumber as big, stageCost, stageTip, stepPct, stepTip, type Tip, type TipContext } from "@/lib/funnel/tips";

/*
 * The funnel diagram: one bar per stage, narrowing from impression to purchase, with the ads and
 * organic streams flowing between them and the rate into the next stage on top. Hovering, focusing
 * or tapping any bar or stream shows its details. Amber = ads, navy = organic, slate = not split by Amazon,
 * dashed outline = Amazon hasn't given us that stage yet.
 */

export const ADS = "bg-brand";
export const ORGANIC = "bg-navy-400";
const UNSPLIT = "bg-navy-300";

export { stepPct };
export const brandRateOf = (brand: Funnel | undefined, k: StepKey | null) => (k && brand ? (brand.steps.find((s) => s.key === k)?.rate ?? null) : null);

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-2.5 rounded-[3px]", className)} aria-hidden />
      {label}
    </span>
  );
}

export function FunnelLegend({ journey }: { journey: Journey }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-semibold text-muted">
      <Swatch className={ADS} label="Ads" />
      {journey.mode === "search" && (
        <>
          <Swatch className={ORGANIC} label="Organic (est.)" />
          <Swatch className={UNSPLIT} label="Ads + organic" />
        </>
      )}
      {journey.stages.some((s) => s.value == null) && <Swatch className="border border-dashed border-navy-300" label="Waiting for Amazon" />}
    </div>
  );
}

const adsShare = (s: JourneyStage) => (s.value && s.ads != null && s.organic != null ? s.ads / s.value : null);

/** The filled part of a stage, split into ads and organic when Amazon tells us. `size` is its length in px, when known. */
function Fill({ stage, vertical, size }: { stage: JourneyStage; vertical: boolean; size?: number }) {
  if (stage.value == null)
    return (
      <span className="grid size-full place-items-center rounded-lg border-[1.5px] border-dashed border-navy-300/70 bg-canvas text-navy-300">
        <Hourglass className="size-4" strokeWidth={1.75} aria-hidden />
      </span>
    );
  const share = adsShare(stage);
  if (share == null) return <span className={cn("block size-full rounded-lg", stage.ads != null ? ADS : UNSPLIT)} />;
  const part = (v: number, cls: string) =>
    v > 0 && (
      <span className={cn("grid min-h-0 min-w-0 place-items-center text-xs font-bold", cls)} style={{ flexGrow: v, flexBasis: 0 }}>
        {(size != null ? v * size >= 22 : v >= 0.2) && pct(v, 0)}
      </span>
    );
  return (
    <span className={cn("flex size-full gap-0.5 overflow-hidden rounded-lg", vertical ? "flex-col" : "flex-row")}>
      {part(share, cn(ADS, "text-navy-900"))}
      {part(1 - share, cn(ORGANIC, "text-white"))}
    </span>
  );
}

function RatePill({ stage, brand, leak }: { stage: JourneyStage; brand?: Funnel; leak?: Leak | null }) {
  const weak = !!leak && leak.step === stage.step;
  const avg = brandRateOf(brand, stage.step);
  return (
    <span className={cn("inline-flex flex-col items-center rounded-xl px-2.5 py-1.5 text-center leading-tight shadow-card", weak ? "bg-bad text-white" : "border border-line bg-surface text-ink")}>
      <span className="text-sm font-bold">{stepPct(stage.step, stage.rate)}</span>
      {avg != null && <span className={cn("text-[11px] whitespace-nowrap", weak ? "text-white/90" : "text-muted")}>brand {stepPct(stage.step, avg)}</span>}
    </span>
  );
}

function Split({ stage }: { stage: JourneyStage }) {
  if (stage.value == null) return <span className="text-muted">Needs Brand Analytics</span>;
  if (stage.ads == null) return <span className="text-muted">Ads + organic</span>;
  if (stage.organic == null) return null; // ads only: the legend and stage names say so
  return (
    <span className="flex flex-col gap-0.5 text-ink-2">
      <Swatch className={ADS} label={big(stage.ads)} />
      <Swatch className={ORGANIC} label={big(stage.organic)} />
    </span>
  );
}

const COLOR = { ads: "var(--color-brand)", organic: "var(--color-navy-400)", both: "var(--color-navy-300)" };
const H = 232;

/** The streams from one bar to the next: ads above, organic below, blending where Amazon stops splitting them. */
function Streams({ from, to, a, b }: { from: JourneyStage; to: JourneyStage; a: number; b: number }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [sa, sb] = [adsShare(from), adsShare(to)];
  const band = (a0: number, a1: number, b0: number, b1: number) => `M0 ${a0} C50 ${a0} 50 ${b0} 100 ${b0} V${b1} C50 ${b1} 50 ${a1} 0 ${a1} Z`;
  const [ta, tb] = [(H - a) / 2, (H - b) / 2];
  const colorOf = (s: JourneyStage, stream: "ads" | "organic") => (adsShare(s) != null ? COLOR[stream] : s.ads != null ? COLOR.ads : COLOR.both);
  const share = sa ?? sb;
  const streams: Array<{ key: "ads" | "organic"; d: string }> =
    share == null
      ? [{ key: "ads", d: band(ta, ta + a, tb, tb + b) }]
      : [
          { key: "ads", d: band(ta, ta + a * (sa ?? share), tb, tb + b * (sb ?? share)) },
          { key: "organic", d: band(ta + a * (sa ?? share), ta + a, tb + b * (sb ?? share), tb + b) },
        ];
  return (
    <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
      <defs>
        {streams.map((s) => (
          <linearGradient key={s.key} id={`${id}${s.key}`}>
            <stop offset="0%" stopColor={colorOf(from, s.key)} />
            <stop offset="100%" stopColor={colorOf(to, s.key)} />
          </linearGradient>
        ))}
      </defs>
      {streams.map((s) => (
        <path key={s.key} d={s.d} fill={`url(#${id}${s.key})`} opacity={0.3} />
      ))}
    </svg>
  );
}

const lost = (from: JourneyStage | undefined, to: JourneyStage) => (from?.value != null && to.value != null && from.value > to.value ? from.value - to.value : null);

export function FunnelChart({ ctx, brand, leak }: { ctx: TipContext; brand?: Funnel; leak?: Leak | null }) {
  const { journey } = ctx;
  const heights = journeyHeights(journey);
  const px = heights.map((h) => Math.max(10, Math.round(h * H)));
  const last = journey.stages.length - 1;
  const cost = (s: JourneyStage) => stageCost(ctx.input, journey.mode, s.key);
  /** A step hidden behind a missing stage is still described by the rate that skips it. */
  const tipInto = (s: JourneyStage): Tip => (s.step ? stepTip(ctx, s.step) : { title: `Into ${s.label.toLowerCase()}`, lines: s.rate != null ? [{ label: "Clicks that buy", value: pct(s.rate) }] : [], note: "Cart adds are missing for these dates, so this step can't be compared with the brand." });
  // The last stage before this one that has a number.
  const before = (i: number) => journey.stages.slice(0, i).findLast((s) => s.value != null);

  return (
    <figure>
      {/* Wide screens: left to right. Pointing at one part fades the others. */}
      <div
        className="hidden md:grid [&_[data-part]]:transition-opacity [&:has([data-part]:hover)_[data-part]:not(:hover)]:opacity-45"
        style={{ gridTemplateColumns: "minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr)" }}
      >
        {journey.stages.map((s, i) => (
          <div key={s.key} style={{ gridColumn: i * 2 + 1, gridRow: 1 }} className="pb-3">
            <div className="text-[13px] font-semibold whitespace-nowrap text-muted">{s.label}</div>
            <div className="mt-0.5 font-display text-[22px] leading-tight font-bold text-ink">{s.value == null ? <span className="text-faint">—</span> : big(s.value)}</div>
          </div>
        ))}
        {journey.stages.map((s, i) => (
          <HoverCard key={s.key} tip={stageTip(ctx, i)} interactive label={`${s.label} details`} style={{ gridColumn: i * 2 + 1, gridRow: 2, height: px[i] }} className="self-center">
            <Fill stage={s} vertical size={px[i]} />
          </HoverCard>
        ))}
        {journey.stages.slice(0, last).map((s, i) => {
          const next = journey.stages[i + 1];
          // Clicks → missing cart adds has no rate of its own: it shares the click → order details.
          const target = next.rate != null ? next : journey.stages.slice(i + 1).find((x) => x.rate != null);
          return (
            <HoverCard key={s.key} tip={target ? tipInto(target) : { title: "No data yet", lines: [] }} interactive={next.rate != null} label={target?.step ? `${STEP_LABELS[target.step]} details` : undefined} style={{ gridColumn: i * 2 + 2, gridRow: 2, height: H }} className="relative">
              <Streams from={s} to={next} a={px[i]} b={px[i + 1]} />
              {next.rate != null && (
                <span className="absolute inset-0 grid place-items-center">
                  <RatePill stage={next} brand={brand} leak={leak} />
                </span>
              )}
            </HoverCard>
          );
        })}
        {journey.stages.map((s, i) => {
          const c = cost(s);
          return (
            <div key={s.key} style={{ gridColumn: i * 2 + 1, gridRow: 3 }} className="space-y-1.5 pt-3 text-xs font-semibold">
              <Split stage={s} />
              {c && (
                <div className="font-normal text-muted">
                  <span className="font-bold text-ink">{money(c.value)}</span> ad cost {c.unit}
                </div>
              )}
            </div>
          );
        })}
        {journey.stages.slice(1).map((s, i) => {
          const n = lost(before(i + 1), s);
          return (
            n != null && (
              <div key={s.key} style={{ gridColumn: i * 2 + 2, gridRow: 3 }} className="px-1 pt-3 text-center text-xs text-muted">
                <span className="block font-bold text-ink-2">{big(n)}</span>
                drop off
              </div>
            )
          );
        })}
      </div>

      {/* Phones: top to bottom. Tap a bar or a rate for its details. */}
      <ol className="md:hidden">
        {journey.stages.map((s, i) => {
          const c = cost(s);
          return (
            <li key={s.key} className="flex flex-col items-center">
              {i > 0 &&
                (s.rate != null ? (
                  <HoverCard tip={tipInto(s)} interactive label="Step details" className="my-2.5">
                    <RatePill stage={s} brand={brand} leak={leak} />
                  </HoverCard>
                ) : (
                  <div className="h-3" />
                ))}
              <div className="mb-1.5 flex items-baseline gap-2">
                <span className="text-[13px] font-semibold text-muted">{s.label}</span>
                <span className="font-display text-lg font-bold text-ink">{s.value == null ? "—" : big(s.value)}</span>
              </div>
              <HoverCard tip={stageTip(ctx, i)} interactive label={`${s.label} details`} className="h-10" style={{ width: `${Math.max(12, heights[i] * 100)}%` }}>
                <Fill stage={s} vertical={false} />
              </HoverCard>
              <div className="mt-1.5 text-center text-xs font-semibold [&>span]:flex-row [&>span]:justify-center [&>span]:gap-3">
                <Split stage={s} />
                {c && (
                  <div className="mt-0.5 font-normal text-muted">
                    <span className="font-bold text-ink">{money(c.value)}</span> ad cost {c.unit}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

/** A product's funnel shape, small enough for a list row. The values are in the row beside it. */
export function MiniFunnel({ journey, leak }: { journey: Journey; leak: Leak | null }) {
  const heights = journeyHeights(journey);
  const [W, H, BAR, GAP] = [148, 44, 28, 12];
  const px = heights.map((h) => Math.max(4, Math.round(h * H)));
  const x = (i: number) => i * (BAR + GAP);
  const label = journey.stages.map((s) => `${s.label} ${s.value == null ? "not available" : big(s.value)}`).join(", ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label} className="shrink-0">
      {journey.stages.slice(0, -1).map((s, i) => {
        const [a, b] = [px[i], px[i + 1]];
        const next = journey.stages[i + 1];
        const weak = !!leak && next.step === leak.step;
        return (
          <path
            key={s.key}
            d={`M${x(i) + BAR} ${(H - a) / 2} L${x(i + 1)} ${(H - b) / 2} V${(H + b) / 2} L${x(i) + BAR} ${(H + a) / 2} Z`}
            fill={weak ? "var(--color-bad)" : "var(--color-navy-300)"}
            opacity={weak ? 0.75 : 0.22}
          />
        );
      })}
      {journey.stages.map((s, i) =>
        s.value == null ? (
          <rect key={s.key} x={x(i) + 0.75} y={(H - px[i]) / 2 + 0.75} width={BAR - 1.5} height={px[i] - 1.5} rx={3} fill="var(--color-canvas)" stroke="var(--color-navy-300)" strokeDasharray="3 3" />
        ) : (
          <rect key={s.key} x={x(i)} y={(H - px[i]) / 2} width={BAR} height={px[i]} rx={3} fill={journey.mode === "ads" ? "var(--color-brand)" : "var(--color-navy-400)"} />
        ),
      )}
    </svg>
  );
}

/** A rate against the brand's: the bar is the product, the tick in the middle is the brand's average. */
export function RateVsBrand({ rate, brand, weak }: { rate: number | null; brand: number | null; weak?: boolean }) {
  const width = rate != null && brand ? Math.min(1, rate / (brand * 2)) : null;
  return (
    <div className="relative h-2 rounded-pill bg-navy-300/20" aria-hidden>
      {width != null && <div className={cn("h-full rounded-pill", weak ? "bg-bad" : ORGANIC)} style={{ width: `${Math.max(2, width * 100)}%` }} />}
      {brand != null && <div className="absolute -top-1 left-1/2 h-4 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-surface" />}
    </div>
  );
}

/** One whole split into ads and organic, with each share printed when it fits. */
export function AdsOrganicBar({ ads, organic, title }: { ads: number; organic: number; title: string }) {
  const total = ads + organic;
  if (total <= 0) return <div className="h-7 rounded-lg bg-canvas" />;
  const part = (v: number, cls: string) =>
    v > 0 && (
      <div className={cn("flex items-center overflow-hidden rounded-[4px] px-2 text-xs font-bold", cls)} style={{ width: `${(v / total) * 100}%` }} >
        {v / total >= 0.12 && pct(v / total, 0)}
      </div>
    );
  return (
    <div className="flex h-7 gap-0.5" role="img" aria-label={`${title}: ads ${pct(ads / total, 0)}, organic ${pct(organic / total, 0)}`}>
      {part(ads, cn(ADS, "text-navy-900"))}
      {part(organic, cn(ORGANIC, "text-white"))}
    </div>
  );
}

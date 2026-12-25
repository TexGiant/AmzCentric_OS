import { Hourglass } from "lucide-react";
import { cn } from "@/components/ui";
import { compact, int, pct } from "@/lib/format";
import { journeyHeights, type Funnel, type Journey, type JourneyStage, type Leak, type StepKey } from "@/lib/funnel/rules";

/*
 * The funnel diagram: one bar per stage, narrowing from impression to purchase, with the rate
 * into the next stage between the bars. Amber = ads, navy = organic, slate = not split by Amazon,
 * dashed outline = Amazon hasn't given us that stage yet.
 */

export const ADS = "bg-brand";
export const ORGANIC = "bg-navy-400";
const UNSPLIT = "bg-navy-300";

const big = (v: number) => (v >= 100000 ? compact(v) : int(v));
/** Click rates are fractions of a percent, so they need a second decimal. */
export const stepPct = (k: StepKey | null, v: number | null) => pct(v, k === "searchCtr" || k === "adCtr" ? 2 : 1);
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

/** The filled part of a stage, split into ads and organic when Amazon tells us. */
function Fill({ stage, vertical }: { stage: JourneyStage; vertical: boolean }) {
  if (stage.value == null)
    return (
      <div className="grid size-full place-items-center rounded-lg border-[1.5px] border-dashed border-navy-300/70 bg-canvas text-navy-300">
        <Hourglass className="size-4" strokeWidth={1.75} aria-hidden />
      </div>
    );
  const share = stage.value > 0 && stage.ads != null && stage.organic != null ? stage.ads / stage.value : null;
  if (share == null) return <div className={cn("size-full rounded-lg", stage.ads != null ? ADS : UNSPLIT)} />;
  return (
    <div className={cn("flex size-full gap-0.5 overflow-hidden rounded-lg", vertical ? "flex-col" : "flex-row")}>
      {share > 0 && <div className={ADS} style={{ flexGrow: share, flexBasis: 0 }} />}
      {share < 1 && <div className={ORGANIC} style={{ flexGrow: 1 - share, flexBasis: 0 }} />}
    </div>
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

export function FunnelChart({ journey, brand, leak }: { journey: Journey; brand?: Funnel; leak?: Leak | null }) {
  const heights = journeyHeights(journey);
  const H = 208;
  const px = heights.map((h) => Math.max(10, Math.round(h * H)));
  const last = journey.stages.length - 1;
  return (
    <figure>
      {/* Wide screens: left to right */}
      <div className="hidden md:grid" style={{ gridTemplateColumns: "minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr) minmax(0,1fr) minmax(0,1.25fr)" }}>
        {journey.stages.map((s, i) => (
          <div key={s.key} style={{ gridColumn: i * 2 + 1, gridRow: 1 }} className="pb-3">
            <div className="text-[13px] font-semibold whitespace-nowrap text-muted">{s.label}</div>
            <div className="mt-0.5 font-display text-[22px] leading-tight font-bold text-ink">{s.value == null ? <span className="text-faint">—</span> : big(s.value)}</div>
          </div>
        ))}
        {journey.stages.map((s, i) => (
          <div key={s.key} style={{ gridColumn: i * 2 + 1, gridRow: 2, height: H }} className="flex items-center">
            <div className="w-full" style={{ height: px[i] }}>
              <Fill stage={s} vertical />
            </div>
          </div>
        ))}
        {journey.stages.slice(0, last).map((s, i) => {
          const next = journey.stages[i + 1];
          const [a, b] = [px[i], px[i + 1]];
          return (
            <div key={s.key} style={{ gridColumn: i * 2 + 2, gridRow: 2, height: H }} className="relative">
              <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
                <path d={`M0 ${(H - a) / 2} C50 ${(H - a) / 2} 50 ${(H - b) / 2} 100 ${(H - b) / 2} V${(H + b) / 2} C50 ${(H + b) / 2} 50 ${(H + a) / 2} 0 ${(H + a) / 2} Z`} fill="var(--color-navy-300)" opacity={0.16} />
              </svg>
              {next.rate != null && (
                <div className="absolute inset-0 grid place-items-center">
                  <RatePill stage={next} brand={brand} leak={leak} />
                </div>
              )}
            </div>
          );
        })}
        {journey.stages.map((s, i) => (
          <div key={s.key} style={{ gridColumn: i * 2 + 1, gridRow: 3 }} className="pt-3 text-xs font-semibold">
            <Split stage={s} />
          </div>
        ))}
      </div>

      {/* Phones: top to bottom */}
      <ol className="md:hidden">
        {journey.stages.map((s, i) => (
          <li key={s.key} className="flex flex-col items-center">
            {i > 0 && (s.rate != null ? <div className="py-2.5"><RatePill stage={s} brand={brand} leak={leak} /></div> : <div className="h-3" />)}
            <div className="mb-1.5 flex items-baseline gap-2">
              <span className="text-[13px] font-semibold text-muted">{s.label}</span>
              <span className="font-display text-lg font-bold text-ink">{s.value == null ? "—" : big(s.value)}</span>
            </div>
            <div className="h-9" style={{ width: `${Math.max(12, heights[i] * 100)}%` }}>
              <Fill stage={s} vertical={false} />
            </div>
            <div className="mt-1.5 text-xs font-semibold [&>span]:flex-row [&>span]:gap-3">
              <Split stage={s} />
            </div>
          </li>
        ))}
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
      <title>{label}</title>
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
  const part = (v: number, cls: string, name: string) =>
    v > 0 && (
      <div className={cn("flex items-center overflow-hidden rounded-[4px] px-2 text-xs font-bold", cls)} style={{ width: `${(v / total) * 100}%` }} title={`${name}: ${pct(v / total, 0)}`}>
        {v / total >= 0.12 && pct(v / total, 0)}
      </div>
    );
  return (
    <div className="flex h-7 gap-0.5" role="img" aria-label={`${title}: ads ${pct(ads / total, 0)}, organic ${pct(organic / total, 0)}`}>
      {part(ads, cn(ADS, "text-navy-900"), "Ads")}
      {part(organic, cn(ORGANIC, "text-white"), "Organic")}
    </div>
  );
}

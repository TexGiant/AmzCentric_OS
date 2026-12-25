import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, ExternalLink, Hourglass, PackageSearch, TriangleAlert } from "lucide-react";
import { RateTrendChart } from "@/components/charts";
import { RangePicker } from "@/components/date-range";
import { AdsOrganicBar, FunnelChart, FunnelLegend, RateVsBrand, brandRateOf, stepPct } from "@/components/funnel-chart";
import { FunnelMethod, SellerDataNotice } from "@/components/funnel-notes";
import { HoverCard } from "@/components/hover-card";
import { Card, CardHeader, Empty, Kpi, PageHeader, Pill, buttonClass, cn } from "@/components/ui";
import { rangeParams } from "@/lib/dates";
import { int, money, pct } from "@/lib/format";
import { adRateTrend, loadFunnel, tipContext, type ProductFunnel } from "@/lib/funnel/load";
import { MIN_VOLUME, STEP_LABELS, STEP_PROBLEM, ZERO_ADS, type Funnel } from "@/lib/funnel/rules";
import { splitTip, stepTip, type TipContext } from "@/lib/funnel/tips";
import { change } from "@/lib/metrics";
import { brandRange, customParams, getBrandOr404, param, rangeLabel, type SearchParams } from "@/lib/page";
import { can } from "@/lib/rbac";

type Props = { params: Promise<{ brand: string; asin: string }>; searchParams: SearchParams };

/** Checks access and loads once, shared by the tab title and the page. */
const load = cache(async (slug: string, asin: string, preset?: string, from?: string, to?: string) => {
  const brand = await getBrandOr404(slug, "products");
  if (!/^[A-Z0-9]{10}$/.test(asin)) notFound();
  const range = await brandRange(slug, preset, 30, { from, to });
  const d = await loadFunnel(slug, range.from, range.to);
  return { brand, range, d, product: d.products.find((p) => p.asin === asin) ?? null };
});

async function loadFrom({ params, searchParams }: Props) {
  const [{ brand: slug, asin }, sp] = await Promise.all([params, searchParams]);
  const { from, to } = customParams(sp);
  return { slug, asin, ...(await load(slug, asin, param(sp, "range"), from, to)) };
}

export async function generateMetadata(props: Props) {
  const { asin, product } = await loadFrom(props);
  return { title: `${product?.name ?? asin} funnel` };
}

const AMAZON: Record<string, string> = { US: "com", CA: "ca", MX: "com.mx", UK: "co.uk", GB: "co.uk", DE: "de", FR: "fr", IT: "it", ES: "es", AU: "com.au", JP: "co.jp", IN: "in", AE: "ae" };

export default async function ProductFunnelPage(props: Props) {
  const { slug, asin, brand, range, d, product: p } = await loadFrom(props);
  const query = new URLSearchParams(rangeParams(range));
  const back = (
    <Link href={`/dashboard/${slug}/funnel?${query}`} className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
      <ArrowLeft className="size-4" /> All products
    </Link>
  );
  const picker = <RangePicker basePath={`/dashboard/${slug}/funnel/${asin}`} range={range} maxDate={range.through} />;

  if (!p)
    return (
      <>
        {back}
        <PageHeader eyebrow="Product funnel" title={asin} subtitle={`${brand.name} · ${rangeLabel(range)}`} right={picker} />
        <Card>
          <Empty icon={<PackageSearch />} title="No data for this product in these dates">
            Pick a longer range, or go back to all products.
          </Empty>
        </Card>
      </>
    );

  const [before, trend] = await Promise.all([loadFunnel(slug, range.prevFrom, range.prevTo), adRateTrend(slug, asin, range.from, range.to, range.days)]);
  const ads = p.input.ads;
  const ctx = tipContext(d, before, p);
  const prev = ctx.prev?.input.ads ?? ZERO_ADS;
  const acos = (a: typeof ads) => (a.sales > 0 ? a.cost / a.sales : null);
  const site = AMAZON[brand.countries.includes("US") ? "US" : (brand.countries[0] ?? "")];

  return (
    <>
      {back}
      <PageHeader
        eyebrow="Product funnel"
        title={p.name}
        subtitle={`${brand.name}${p.name === asin ? "" : ` · ${asin}`} · ${rangeLabel(range)}`}
        right={
          <>
            {site && (
              <a href={`https://www.amazon.${site}/dp/${asin}`} target="_blank" rel="noopener noreferrer" className={cn(buttonClass.secondary, "h-9 px-4 text-xs")}>
                View on Amazon <ExternalLink />
              </a>
            )}
            {picker}
          </>
        }
      />
      <SellerDataNotice d={d} isAdmin={can(brand.access, "settings")} />
      <Verdict p={p} />

      <Card className="mt-4">
        <CardHeader
          title="From seeing it to buying it"
          sub={p.journey.mode === "search" ? "Shoppers who found it in Amazon search" : "Shoppers who saw its Sponsored Products ads"}
          right={<FunnelLegend journey={p.journey} />}
        />
        <div className="px-6 py-6">
          <FunnelChart ctx={ctx} brand={d.brandFunnel} leak={p.leak} />
        </div>
      </Card>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi size="sm" label="Ad sales" value={money(ads.sales)} delta={change(ads.sales, prev.sales)} />
        <Kpi size="sm" label="Units from ads" value={int(ads.units)} delta={change(ads.units, prev.units)} />
        <Kpi size="sm" label="Ad spend" value={money(ads.cost)} delta={change(ads.cost, prev.cost)} invert />
        <Kpi size="sm" label="ACOS" value={pct(acos(ads))} delta={change(acos(ads), acos(prev))} invert />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <StepsVsBrand p={p} brand={d.brandFunnel} ctx={ctx} />
        <AdsVsOrganic p={p} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Ad click rate over time" sub="Ad impressions that turn into clicks" />
          <div className="px-4 py-4">
            <RateTrendChart data={trend.map((t) => ({ date: t.date, to: t.to, product: t.ctr, brand: t.brandCtr, detail: `${int(t.clicks)} clicks from ${int(t.impressions)} impressions` }))} digits={2} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Ad conversion over time" sub="Units sold per ad click" />
          <div className="px-4 py-4">
            <RateTrendChart data={trend.map((t) => ({ date: t.date, to: t.to, product: t.cvr, brand: t.brandCvr, detail: `${int(t.units)} units from ${int(t.clicks)} clicks` }))} digits={1} />
          </div>
        </Card>
      </div>
      <FunnelMethod d={d} />
    </>
  );
}

/** The answer first: which step leaks, what it's worth and where to look. */
function Verdict({ p }: { p: ProductFunnel }) {
  if (p.leak) {
    const problem = STEP_PROBLEM[p.leak.step];
    return (
      <section className="flex flex-col gap-x-8 gap-y-4 rounded-2xl border border-bad/25 bg-bad-soft/50 px-6 py-5 md:flex-row md:items-center">
        <TriangleAlert className="hidden size-7 shrink-0 text-bad md:block" strokeWidth={1.75} aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-ink">
            {problem.title}: {stepPct(p.leak.step, p.leak.rate)} vs {stepPct(p.leak.step, p.leak.brandRate)} for the brand
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-2">{problem.hint}</p>
        </div>
        {p.upside && (
          <div className="shrink-0">
            <div className="text-xs font-semibold text-muted">Could add about</div>
            <div className="font-display text-2xl font-bold text-ink">{p.upside.sales != null ? money(p.upside.sales, 0) : `${int(p.upside.units)} units`}</div>
            <div className="text-xs text-muted">if this step matched the brand</div>
          </div>
        )}
      </section>
    );
  }
  const low = p.status === "low";
  return (
    <section className={cn("flex items-center gap-4 rounded-2xl border px-6 py-5", low ? "border-line bg-canvas" : "border-good/25 bg-good-soft/50")}>
      {low ? <Hourglass className="size-6 shrink-0 text-muted" strokeWidth={1.75} aria-hidden /> : <CheckCircle2 className="size-7 shrink-0 text-good" strokeWidth={1.75} aria-hidden />}
      <div>
        <h2 className="text-lg font-bold text-ink">{low ? "Not enough traffic to judge yet" : "On track"}</h2>
        <p className="mt-0.5 text-sm text-ink-2">{low ? "Try a longer date range." : "No step runs far below the brand's rate."}</p>
      </div>
    </section>
  );
}

function StepsVsBrand({ p, brand, ctx }: { p: ProductFunnel; brand: Funnel; ctx: TipContext }) {
  const steps = p.funnel.steps.filter((s) => s.rate != null);
  return (
    <Card>
      <CardHeader title="Each step vs the brand" sub="The dark line is the brand's average" />
      {steps.length ? (
        <ul className="space-y-1 px-4 py-3">
          {steps.map((s) => {
            const avg = brandRateOf(brand, s.key);
            return (
              <li key={s.key}>
                <HoverCard tip={stepTip(ctx, s.key)} interactive label={`${STEP_LABELS[s.key]} details`} className="px-2 py-2 transition-colors hover:bg-canvas">
                <span className="mb-2.5 flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-semibold text-ink-2">{STEP_LABELS[s.key]}</span>
                  <span className="text-right whitespace-nowrap">
                    <span className="font-bold text-ink tabular">{stepPct(s.key, s.rate)}</span>
                    <span className="ml-2 text-xs text-muted tabular">brand {stepPct(s.key, avg)}</span>
                  </span>
                </span>
                <RateVsBrand rate={s.rate} brand={avg} weak={p.leak?.step === s.key} />
                {s.volume < MIN_VOLUME[s.key] && <span className="mt-1.5 block text-xs text-muted">Too little traffic to judge this step</span>}
                </HoverCard>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title="No rates yet">This product had no impressions in these dates.</Empty>
      )}
    </Card>
  );
}

function AdsVsOrganic({ p }: { p: ProductFunnel }) {
  const LABEL = { impressions: "Search impressions", sessions: "Page visits", units: "Units sold", sales: "Sales" } as const;
  const rows = p.funnel.stages.flatMap((s) => (s.key in LABEL && s.total != null && s.ads != null && s.organic != null ? [{ key: s.key as keyof typeof LABEL, total: s.total, ads: Math.min(s.ads, s.total), organic: s.organic }] : []));
  const bb = p.funnel.buyBoxPct;
  return (
    <Card>
      <CardHeader title="Ads vs organic" sub="How much this product relies on ads" right={bb != null && <Pill tone={bb < 90 ? "bad" : "good"}>Buy Box {pct(bb / 100, 0)}</Pill>} />
      {rows.length ? (
        <div className="px-6 py-5">
          <ul className="space-y-4">
            {rows.map((r) => (
              <li key={r.key}>
                <div className="mb-1.5 flex items-baseline justify-between text-sm">
                  <span className="font-semibold text-ink-2">{LABEL[r.key]}</span>
                  <span className="font-bold text-ink tabular">{r.key === "sales" ? money(r.total) : int(r.total)}</span>
                </div>
                <HoverCard tip={splitTip(LABEL[r.key], r.ads, r.organic, r.key === "sales")} interactive label={`${LABEL[r.key]} details`}>
                  <AdsOrganicBar ads={r.ads} organic={r.organic} title={LABEL[r.key]} />
                </HoverCard>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex gap-4 text-xs font-semibold text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px] bg-brand" /> Ads
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px] bg-navy-400" /> Organic (est.)
            </span>
          </div>
        </div>
      ) : (
        <Empty icon={<Hourglass />} title="Waiting for Seller Central data">
          Page visits, total sales, the organic share and Buy Box appear here once Amazon&apos;s reports arrive.
        </Empty>
      )}
    </Card>
  );
}

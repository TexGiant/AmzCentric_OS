import { ArrowRight, CheckCircle2 } from "lucide-react";
import { HoverCard } from "@/components/hover-card";
import { OpenOnClick, ProductImage, ProductName } from "@/components/product-id";
import { Card, CardHeader, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { RangePicker } from "@/components/date-range";
import { DataTable } from "@/components/data-table";
import { FunnelChart, FunnelLegend, brandRateOf, stepPct } from "@/components/funnel-chart";
import { FunnelExplorer, type ExplorerRow, type RateCell } from "@/components/funnel-explorer";
import { FunnelMethod, SellerDataNotice } from "@/components/funnel-notes";
import { rangeParams } from "@/lib/dates";
import { money, pct } from "@/lib/format";
import { brandTipContext, loadFunnel, tipContext, type ProductFunnel } from "@/lib/funnel/load";
import { funnelTip, salesTip, stepTip, type Tip, type TipContext } from "@/lib/funnel/tips";
import { STEP_PROBLEM, type Funnel, type Journey, type StepKey } from "@/lib/funnel/rules";
import { change } from "@/lib/metrics";
import { brandRange, customParams, getBrandOr404, param, rangeLabel, type BrandParams, type SearchParams } from "@/lib/page";
import { can } from "@/lib/rbac";

export const metadata = { title: "Product funnel" };

const over = (a: number, b: number) => (b > 0 ? a / b : null);

export default async function FunnelPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "products");
  const range = await brandRange(slug, param(sp, "range"), 30, customParams(sp));
  const [d, before] = await Promise.all([loadFunnel(slug, range.from, range.to), loadFunnel(slug, range.prevFrom, range.prevTo)]);
  const prev = before.brandInput.ads;

  const ads = d.brandInput.ads;
  const query = new URLSearchParams(rangeParams(range));
  const hrefOf = (asin: string) => `/dashboard/${slug}/funnel/${encodeURIComponent(asin)}?${query}`;
  const salesLabel = d.hasTraffic ? "Total sales" : "Ad sales";
  const attention = d.products.filter((p) => p.leak).sort((a, b) => (b.upside?.sales ?? 0) - (a.upside?.sales ?? 0));

  return (
    <>
      <PageHeader
        eyebrow="Products & market"
        title="Product funnel"
        subtitle={`${brand.name} · from seeing a product to buying it · ${rangeLabel(range)}`}
        right={<RangePicker basePath={`/dashboard/${slug}/funnel`} range={range} maxDate={range.through} />}
      />
      <SellerDataNotice d={d} isAdmin={can(brand.access, "settings")} />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader
            title="Whole brand"
            sub={d.brandJourney.mode === "search" ? "Everyone who found the products in Amazon search" : "Shoppers who saw a Sponsored Products ad"}
            right={<FunnelLegend journey={d.brandJourney} />}
          />
          <div className="px-6 py-6">
            <FunnelChart ctx={brandTipContext(d, before)} />
          </div>
        </Card>

        <Card className="flex flex-col">
          <CardHeader title="Fix these first" sub="Weakest step, by the sales it could add" />
          {attention.length ? (
            <ul className="divide-y divide-line">
              {attention.slice(0, 4).map((p) => (
                <li key={p.asin}>
                  <OpenOnClick href={hrefOf(p.asin)} className="block px-6 py-3.5 transition-colors hover:bg-canvas">
                    <span className="flex items-center gap-3">
                      <ProductImage p={p.label} className="size-10" />
                      <ProductName p={p.label} className="flex-1" />
                      <a href={hrefOf(p.asin)} target="_blank" rel="noopener" aria-label={`Open the funnel for ${p.name} in a new tab`} className="rounded-full p-1.5 text-muted hover:text-brand-ink">
                        <ArrowRight className="size-4" />
                      </a>
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                      <Pill tone="bad">{STEP_PROBLEM[p.leak!.step].title}</Pill>
                      <span>
                        {stepPct(p.leak!.step, p.leak!.rate)} vs brand {stepPct(p.leak!.step, p.leak!.brandRate)}
                      </span>
                    </span>
                    {p.upside?.sales != null && <span className="mt-1.5 block text-xs font-semibold text-ink-2">Could add about {money(p.upside.sales, 0)} in sales</span>}
                  </OpenOnClick>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon={<CheckCircle2 />} title="No clear leaks">
              No product runs far below the brand&apos;s rates with enough traffic to judge.
            </Empty>
          )}
          <Health products={d.products} />
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi size="sm" label="Ad sales" value={money(ads.sales)} delta={change(ads.sales, prev.sales)} />
        <Kpi size="sm" label="ACOS" value={pct(over(ads.cost, ads.sales))} delta={change(over(ads.cost, ads.sales), over(prev.cost, prev.sales))} invert />
        <Kpi size="sm" label="Ad click rate" value={pct(over(ads.clicks, ads.impressions), 2)} delta={change(over(ads.clicks, ads.impressions), over(prev.clicks, prev.impressions))} />
        {d.brandFunnel.organicUnitShare != null ? (
          <Kpi size="sm" label="Organic share of units" value={pct(d.brandFunnel.organicUnitShare)} sub="Sold without an ad click (est.)" />
        ) : (
          <Kpi size="sm" label="Ad clicks that buy" value={pct(over(ads.units, ads.clicks))} delta={change(over(ads.units, ads.clicks), over(prev.units, prev.clicks))} />
        )}
      </div>

      <Card className="mt-4 overflow-hidden">
        <FunnelExplorer
          rows={d.products.map((p) => explorerRow(p, d.brandFunnel, hrefOf(p.asin), tipContext(d, before, p)))}
          brand={{ mode: d.brandJourney.mode, click: d.brandJourney.stages[1].rate, conversion: conversionOf(d.brandJourney) }}
          salesLabel={salesLabel}
          table={<FunnelTable products={d.products} hrefOf={hrefOf} exportName={`${slug}-funnel-${range.from}-${range.to}`} search={d.hasSearch} traffic={d.hasTraffic} />}
        />
      </Card>
      <FunnelMethod d={d} />
    </>
  );
}

/** How many products are fine, leaking, or too quiet to judge. */
function Health({ products }: { products: ProductFunnel[] }) {
  const parts = [
    { label: "On track", cls: "bg-good", items: products.filter((p) => p.status === "ok") },
    { label: "Needs attention", cls: "bg-bad", items: products.filter((p) => p.status === "attention") },
    { label: "Not enough data", cls: "bg-faint", items: products.filter((p) => p.status === "low") },
  ].filter((p) => p.items.length > 0);
  const total = products.reduce((a, p) => a + p.sales, 0);
  const tip = (label: string, items: ProductFunnel[]): Tip => ({
    title: `${label}: ${items.length} of ${products.length}`,
    lines: [
      { label: "Share of sales", value: pct(over(items.reduce((a, p) => a + p.sales, 0), total), 0) },
      ...items.slice(0, 5).map((p) => ({ label: p.name, value: money(p.sales, 0) })),
    ],
    note: items.length > 5 ? `And ${items.length - 5} more.` : undefined,
  });
  if (!parts.length) return null;
  return (
    <div className="mt-auto border-t border-line px-6 py-4">
      <div className="text-xs font-semibold text-muted">
        {products.length} {products.length === 1 ? "product" : "products"}
      </div>
      <div className="flex gap-0.5">
        {parts.map((p) => (
          <HoverCard key={p.label} tip={tip(p.label, p.items)} interactive className="py-2" style={{ flexGrow: p.items.length, flexBasis: 0 }}>
            <span className={`block h-2.5 rounded-[4px] ${p.cls}`} />
          </HoverCard>
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${p.cls}`} aria-hidden />
            {p.label} <span className="font-bold text-ink">{p.items.length}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

const conversionOf = (j: Journey) => over(j.stages[3].value ?? 0, j.stages[1].value ?? 0);

function explorerRow(p: ProductFunnel, brand: Funnel, href: string, ctx: TipContext): ExplorerRow {
  const cell = (step: StepKey): RateCell => ({ step, rate: rate(p.funnel, step), brand: brandRateOf(brand, step), tip: stepTip(ctx, step) });
  const search = p.journey.mode === "search";
  const cart = search && p.input.search?.cartAdds != null;
  return {
    asin: p.asin,
    name: p.name,
    sku: p.label.sku,
    label: p.label,
    href,
    journey: p.journey,
    leak: p.leak,
    status: p.status,
    click: cell(search ? "searchCtr" : "adCtr"),
    cart: cart ? cell("clickToCart") : null,
    buy: cell(cart ? "cartToPurchase" : "adCvr"),
    conversion: conversionOf(p.journey),
    sales: p.sales,
    spend: p.input.ads.cost,
    acos: over(p.input.ads.cost, p.input.ads.sales),
    upsideSales: p.upside?.sales ?? null,
    funnelTip: funnelTip(ctx, p.name),
    salesTip: salesTip(ctx),
  };
}

function rate(f: Funnel, key: StepKey) {
  return f.steps.find((s) => s.key === key)?.rate ?? null;
}

/** Every number, for sorting, filtering and CSV. Columns with no data at all are left out. */
function FunnelTable({ products, hrefOf, exportName, search, traffic }: { products: ProductFunnel[]; hrefOf: (asin: string) => string; exportName: string; search: boolean; traffic: boolean }) {
  const stage = (f: Funnel, key: Funnel["stages"][number]["key"]) => f.stages.find((s) => s.key === key)!;
  return (
    <DataTable
      searchKeys={["asin", "name", "sku"]}
      exportName={exportName}
      defaultSort={{ key: "sales", dir: "desc" }}
      columns={[
        { key: "name", label: "Product", hrefKey: "amazon", width: "320px" },
        { key: "asin", label: "ASIN", hrefKey: "amazon", nowrap: true },
        { key: "sku", label: "SKU", nowrap: true },
        { key: "open", label: "Funnel", hrefKey: "href", nowrap: true, noExport: true },
        ...(search
          ? [
              { key: "impressions", label: "Search impr.", format: "int" as const },
              { key: "organicImpShare", label: "Organic impr.", format: "pct" as const, tag: "est." },
              { key: "searchCtr", label: "Search CTR", format: "pct" as const },
              { key: "clickToCart", label: "Click → cart", format: "pct" as const },
              { key: "cartToPurchase", label: "Cart → buy", format: "pct" as const },
            ]
          : []),
        ...(traffic
          ? [
              { key: "sessions", label: "Sessions", format: "int" as const },
              { key: "unitSession", label: "Unit session %", format: "pct" as const },
              { key: "organicUnits", label: "Organic units", format: "int" as const, tag: "est." },
              { key: "organicShare", label: "Organic share", format: "pct" as const },
              { key: "buyBox", label: "Buy Box", format: "pct" as const },
            ]
          : []),
        { key: "adImpressions", label: "Ad impr.", format: "int" },
        { key: "adClicks", label: "Ad clicks", format: "int" },
        { key: "adCtr", label: "Ad CTR", format: "pct" },
        { key: "adUnits", label: "Ad units", format: "int" },
        { key: "adCvr", label: "Ad click → unit", format: "pct" },
        { key: "sales", label: traffic ? "Total sales" : "Ad sales", format: "money" },
        { key: "leak", label: "Weakest step", badge: Object.fromEntries(Object.values(STEP_PROBLEM).map((p) => [p.title, "bad"])), nowrap: true },
      ]}
      rows={products.map(({ asin, name, label, funnel: f, input, leak, sales }) => ({
        name,
        amazon: label.amazon,
        sku: label.sku ?? (name === asin ? null : name),
        open: "Open",
        href: hrefOf(asin),
        asin,
        impressions: stage(f, "impressions").total,
        organicImpShare: f.organicImpressionShare,
        searchCtr: rate(f, "searchCtr"),
        clickToCart: rate(f, "clickToCart"),
        cartToPurchase: rate(f, "cartToPurchase"),
        sessions: stage(f, "sessions").total,
        unitSession: rate(f, "unitSession"),
        organicUnits: stage(f, "units").organic,
        organicShare: f.organicUnitShare,
        buyBox: f.buyBoxPct == null ? null : f.buyBoxPct / 100,
        adImpressions: input.ads.impressions,
        adClicks: input.ads.clicks,
        adCtr: rate(f, "adCtr"),
        adUnits: input.ads.units,
        adCvr: rate(f, "adCvr"),
        sales,
        leak: leak ? STEP_PROBLEM[leak.step].title : null,
      }))}
    />
  );
}

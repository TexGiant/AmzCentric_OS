import Link from "next/link";
import { Alert, Card, CardHeader, Kpi, PageHeader, Pill, buttonClass, cn, selectClass } from "@/components/ui";
import { RangePicker } from "@/components/date-range";
import { DataTable } from "@/components/data-table";
import { data } from "@/lib/data";
import { addDays, shortDate } from "@/lib/dates";
import { compact, int, money, pct } from "@/lib/format";
import {
  STEP_LABELS,
  addAds,
  biggestLeak,
  buildFunnel,
  combineInputs,
  searchByAsin,
  trafficByAsin,
  weeksInside,
  ZERO_ADS,
  type AdCounts,
  type Funnel,
  type FunnelInput,
  type Leak,
  type StepKey,
} from "@/lib/funnel/rules";
import { funnelData } from "@/lib/funnel/store";
import { brandRange, customParams, getBrandOr404, param, rangeLabel, type BrandParams, type SearchParams } from "@/lib/page";
import { can } from "@/lib/rbac";

export const metadata = { title: "Product funnel" };

/** What usually causes a weak step, and where to look first. */
const LEAK_HINT: Record<StepKey, string> = {
  searchCtr: "Shoppers see it in search but don't click: check the main image, title, price, rating and review count against the products around it.",
  clickToCart: "Shoppers open the page but don't add to cart: check price, images, A+ content, reviews, the delivery date shown and whether we hold the Buy Box.",
  cartToPurchase: "Carts are abandoned: check for a price jump at checkout, slow delivery, an expired coupon, low stock or a competitor deal.",
  unitSession: "Page visits don't turn into orders: check the listing, price, reviews and Buy Box.",
  adCtr: "Ads are shown but rarely clicked: check targeting relevance, the main image and placements.",
  adCvr: "Ad clicks don't buy: check search terms that don't match the product, add negatives, and check the listing.",
};

const asAds = (p: { impressions: number; clicks: number; units: number; orders: number; sales: number; cost: number }): AdCounts => ({
  impressions: p.impressions,
  clicks: p.clicks,
  units: p.units,
  orders: p.orders,
  sales: p.sales,
  cost: p.cost,
});

export default async function FunnelPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "products");
  const range = await brandRange(slug, param(sp, "range"), 30, customParams(sp));
  const seller = await funnelData(slug, range.from, range.to);

  // Brand Analytics comes in Sunday–Saturday weeks: use the ones fully inside the range.
  const weekStarts = weeksInside(
    seller.weeks.map((w) => w.weekStart),
    range.from,
    range.to,
  );
  const weekFrom = weekStarts[0] ?? null;
  const weekTo = weekStarts.length ? addDays(weekStarts.at(-1)!, 6) : null;
  const [ads, adsWeeks] = await Promise.all([
    data().products(slug, range.from, range.to),
    weekFrom && weekTo ? data().products(slug, weekFrom, weekTo) : Promise.resolve([]),
  ]);

  const label = new Map(ads.map((p) => [p.asin, (p.sku ?? "").split(" · ").at(-1) || p.asin]));
  const name = (asin: string) => label.get(asin) ?? asin;
  const adsBy = new Map(ads.map((p) => [p.asin, asAds(p)]));
  const adsWeeksBy = new Map(adsWeeks.map((p) => [p.asin, asAds(p)]));
  const trafficBy = trafficByAsin(seller.traffic);
  const searchBy = searchByAsin(seller.weeks.filter((w) => weekStarts.includes(w.weekStart)));

  const asins = [...new Set([...adsBy.keys(), ...trafficBy.keys(), ...searchBy.keys()])];
  const inputs: FunnelInput[] = asins.map((asin) => ({
    asin,
    ads: adsBy.get(asin) ?? ZERO_ADS,
    adsInWeeks: searchBy.has(asin) ? addAds(ZERO_ADS, adsWeeksBy.get(asin) ?? {}) : null,
    traffic: trafficBy.get(asin) ?? null,
    search: searchBy.get(asin) ?? null,
  }));
  const brandFunnel = buildFunnel(combineInputs("brand", inputs));
  const rows = inputs
    .map((i) => {
      const f = buildFunnel(i);
      return { f, leak: biggestLeak(f, brandFunnel) };
    })
    .sort((a, b) => (stage(b.f, "sales").total ?? stage(b.f, "sales").ads ?? 0) - (stage(a.f, "sales").total ?? stage(a.f, "sales").ads ?? 0));

  const picked = param(sp, "asin");
  const focus = rows.find((r) => r.f.asin === picked) ?? rows.find((r) => r.leak) ?? rows[0];
  const hasTraffic = seller.traffic.length > 0;
  const hasSearch = weekStarts.length > 0;
  const isAdmin = can(brand.access, "settings");

  const keep = new URLSearchParams();
  for (const k of ["range", "from", "to"]) {
    const v = param(sp, k);
    if (v) keep.set(k, v);
  }

  return (
    <>
      <PageHeader
        eyebrow="Products & market"
        title="Product funnel"
        subtitle={`${brand.name} · every product from search impression to purchase, ads vs organic · ${rangeLabel(range)}`}
        right={<RangePicker basePath={`/dashboard/${slug}/funnel`} range={range} maxDate={range.through} />}
      />

      {!seller.ready && (
        <div className="mb-4">
          <Alert tone="warn" title="The funnel tables aren't set up yet">
            Run <code>supabase/migrations/0015_product_funnel.sql</code> (after 0012) in the Supabase SQL editor. Until then this page shows the ads side only.
          </Alert>
        </div>
      )}
      {seller.ready && !seller.linked && (
        <div className="mb-4">
          <Alert tone="info" title="Showing the ads funnel only">
            Organic traffic, sessions, cart adds and total sales come from Seller Central (Sales &amp; Traffic and Brand Analytics).{" "}
            {isAdmin ? (
              <Link href="/settings/seller-central" className="font-semibold underline">
                Connect it in Settings → Seller Central
              </Link>
            ) : (
              "Ask an admin to connect it in Settings → Seller Central."
            )}
          </Alert>
        </div>
      )}
      {seller.linked && seller.ready && (!hasTraffic || !hasSearch) && (
        <div className="mb-4">
          <Alert tone="info" title="Some Seller Central data hasn't arrived for this range">
            {!hasTraffic && "Sales & Traffic (sessions, total units and sales) fills in a few days at a time after connecting. "}
            {!hasSearch && "Brand Analytics search data comes in full Sunday–Saturday weeks, so pick a range that covers at least one full week."}
          </Alert>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Search impression → click" value={pct(rate(brandFunnel, "searchCtr"), 2)} sub="Brand Analytics, ads + organic" />
        <Kpi label="Search click → cart add" value={pct(rate(brandFunnel, "clickToCart"))} />
        <Kpi label="Cart add → purchase" value={pct(rate(brandFunnel, "cartToPurchase"))} />
        <Kpi label="Organic share of units" value={pct(brandFunnel.organicUnitShare)} sub="Units not attributed to Sponsored Products" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <FunnelCard title="Whole brand" sub="All products together" f={brandFunnel} />
        {focus && (
          <FunnelCard
            title={name(focus.f.asin)}
            sub={focus.f.asin}
            f={focus.f}
            brand={brandFunnel}
            leak={focus.leak}
            picker={
              <form method="get" className="flex items-center gap-2">
                {[...keep].map(([k, v]) => (
                  <input key={k} type="hidden" name={k} value={v} />
                ))}
                <select name="asin" defaultValue={focus.f.asin} className={cn(selectClass, "h-9 max-w-[220px] text-sm")} aria-label="Product">
                  {rows.map((r) => (
                    <option key={r.f.asin} value={r.f.asin}>
                      {name(r.f.asin)} ({r.f.asin})
                    </option>
                  ))}
                </select>
                <button type="submit" className={cn(buttonClass.secondary, "h-9")}>
                  Show
                </button>
              </form>
            }
          />
        )}
      </div>

      <Card className="mt-6">
        <CardHeader title="Every product" sub="Rates compare each product with the brand. The biggest leak is the step furthest below the brand's rate, among steps with enough volume." />
        <DataTable
          searchKeys={["asin", "name"]}
          exportName={`${slug}-funnel-${range.from}-${range.to}`}
          defaultSort={{ key: "sales", dir: "desc" }}
          columns={[
            { key: "name", label: "Product" },
            { key: "asin", label: "ASIN", nowrap: true },
            { key: "impressions", label: "Search impr.", format: "int", tag: "BA" },
            { key: "organicImpShare", label: "Organic impr.", format: "pct", tag: "est." },
            { key: "searchCtr", label: "Search CTR", format: "pct" },
            { key: "clickToCart", label: "Click → cart", format: "pct" },
            { key: "cartToPurchase", label: "Cart → buy", format: "pct" },
            { key: "sessions", label: "Sessions", format: "int", tag: "S&T" },
            { key: "unitSession", label: "Unit session %", format: "pct" },
            { key: "adUnits", label: "Ad units", format: "int", tag: "SP" },
            { key: "organicUnits", label: "Organic units", format: "int", tag: "est." },
            { key: "organicShare", label: "Organic share", format: "pct" },
            { key: "sales", label: "Sales", format: "money" },
            { key: "buyBox", label: "Buy Box", format: "pct" },
            { key: "leak", label: "Biggest leak", badge: Object.fromEntries(Object.values(STEP_LABELS).map((l) => [l, "bad"])), nowrap: true },
          ]}
          rows={rows.map(({ f, leak }) => ({
            name: name(f.asin),
            asin: f.asin,
            impressions: stage(f, "impressions").total,
            organicImpShare: f.organicImpressionShare,
            searchCtr: rate(f, "searchCtr"),
            clickToCart: rate(f, "clickToCart"),
            cartToPurchase: rate(f, "cartToPurchase"),
            sessions: stage(f, "sessions").total,
            unitSession: rate(f, "unitSession"),
            adUnits: stage(f, "units").ads,
            organicUnits: stage(f, "units").organic,
            organicShare: f.organicUnitShare,
            sales: stage(f, "sales").total ?? stage(f, "sales").ads,
            buyBox: f.buyBoxPct == null ? null : f.buyBoxPct / 100,
            leak: leak?.label ?? "",
          }))}
        />
      </Card>

      <p className="mt-3 text-xs text-faint">
        {hasSearch && weekFrom && weekTo ? `Search stages (impressions, clicks, cart adds) cover full weeks ${shortDate(weekFrom)} – ${shortDate(weekTo)}. ` : ""}
        Organic = total − Sponsored Products, so it&apos;s an estimate: SP impressions also include product-page placements, and Sponsored Brands / Display sales aren&apos;t split by product yet, so they
        count as organic. Ad sales use Amazon&apos;s 7-day attribution. Ad sessions are SP clicks.
        {seller.trafficThrough ? ` Sales & Traffic through ${shortDate(seller.trafficThrough)}.` : ""}
      </p>
    </>
  );
}

function stage(f: Funnel, key: Funnel["stages"][number]["key"]) {
  return f.stages.find((s) => s.key === key)!;
}

function rate(f: Funnel, key: StepKey) {
  return f.steps.find((s) => s.key === key)?.rate ?? null;
}

/** One funnel: each stage with its ads / organic split, and the rate into the next stage. */
function FunnelCard({ title, sub, f, brand, leak, picker }: { title: string; sub: string; f: Funnel; brand?: Funnel; leak?: Leak | null; picker?: React.ReactNode }) {
  const STEP_AFTER: Partial<Record<Funnel["stages"][number]["key"], StepKey[]>> = {
    impressions: ["searchCtr", "adCtr"],
    clicks: ["clickToCart"],
    sessions: ["unitSession", "adCvr"],
    cartAdds: ["cartToPurchase"],
  };
  return (
    <Card>
      <CardHeader title={title} sub={sub} right={picker} />
      <div className="px-6 py-4">
        {leak && (
          <div className="mb-4 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad-ink">
            <div className="font-bold">
              Biggest leak: {leak.label} · {pct(leak.rate)} vs brand {pct(leak.brandRate)}
            </div>
            <div className="mt-1">{LEAK_HINT[leak.step]}</div>
          </div>
        )}
        <ol className="space-y-3">
          {f.stages.map((s) => {
            const total = s.total ?? (s.ads != null && s.organic != null ? s.ads + s.organic : null);
            const adsShare = total && s.ads != null ? Math.min(1, s.ads / total) : null;
            const money2 = s.key === "sales";
            const fmt = (v: number | null) => (money2 ? money(v, 0) : v != null && v >= 100000 ? compact(v) : int(v));
            return (
              <li key={s.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-semibold text-ink" title={s.source}>
                    {s.label}
                  </span>
                  <span className="tabular font-bold text-ink">{fmt(total ?? s.ads)}</span>
                </div>
                <div className="mt-1 flex h-2.5 overflow-hidden rounded-pill bg-canvas" aria-hidden>
                  {adsShare != null ? (
                    <>
                      <div className="bg-brand" style={{ width: `${adsShare * 100}%` }} />
                      <div className="bg-navy-700" style={{ width: `${(1 - adsShare) * 100}%` }} />
                    </>
                  ) : (
                    s.ads != null && <div className="w-full bg-brand/60" />
                  )}
                </div>
                <div className="mt-1 flex justify-between text-xs text-muted">
                  <span>Ads {s.ads == null ? "—" : fmt(s.ads)}</span>
                  <span>Organic {s.organic == null ? "—" : fmt(s.organic)}</span>
                </div>
                {(STEP_AFTER[s.key] ?? []).map((k) => {
                  const st = f.steps.find((x) => x.key === k)!;
                  const b = brand?.steps.find((x) => x.key === k)?.rate ?? null;
                  const weak = leak?.step === k;
                  return (
                    <div key={k} className={cn("mt-1.5 flex items-center justify-between rounded-lg px-2 py-1 text-xs", weak ? "bg-bad-soft text-bad-ink" : "bg-canvas text-ink-2")}>
                      <span>↓ {STEP_LABELS[k]}</span>
                      <span className="tabular font-semibold">
                        {pct(st.rate, k === "searchCtr" || k === "adCtr" ? 2 : 1)}
                        {brand && <span className="ml-1 font-normal text-muted">brand {pct(b, k === "searchCtr" || k === "adCtr" ? 2 : 1)}</span>}
                      </span>
                    </div>
                  );
                })}
              </li>
            );
          })}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <Pill tone="solid">Ads (Sponsored Products)</Pill>
          <span className="inline-flex h-6 items-center rounded-pill bg-navy-700 px-2.5 font-bold text-white">Organic (est.)</span>
          {f.buyBoxPct != null && <Pill tone={f.buyBoxPct < 90 ? "bad" : "good"}>Buy Box {pct(f.buyBoxPct / 100, 0)}</Pill>}
        </div>
      </div>
    </Card>
  );
}

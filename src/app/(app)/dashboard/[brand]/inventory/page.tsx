import Link from "next/link";
import { Boxes, MapPinOff, Truck, Zap } from "lucide-react";
import { ZipCheckForm } from "@/components/stock-forms";
import { Alert, Card, CardHeader, Empty, IconChip, Kpi, PageHeader, Pill, cn } from "@/components/ui";
import { data } from "@/lib/data";
import { addDays, shortDate } from "@/lib/dates";
import { money } from "@/lib/format";
import { brandClock, getBrandOr404, type BrandParams } from "@/lib/page";
import { can } from "@/lib/rbac";
import { GAP_MIN_SHARE, REGIONS, fastTrends, isFastDrop, regionalView, stockAlerts, type StockAlert } from "@/lib/stock/rules";
import { stockData } from "@/lib/stock/store";

export const metadata = { title: "Stock & Prime" };

const pct = (x: number | null | undefined, d = 0) => (x == null ? "—" : `${(x * 100).toFixed(d)}%`);
const ALERT_ICON: Record<StockAlert["kind"], React.ReactNode> = {
  fast_drop: <Zap />,
  region_gap: <MapPinOff />,
  out: <Boxes />,
  stuck: <Truck />,
};
const NEXT_STEP: Record<StockAlert["kind"], string> = {
  fast_drop: "Spot-check the product page from a zip in the affected region (log it below). If Prime is gone, hold extra ad spend and open a case.",
  region_gap: "Send the next inbound closer to that region; until then, don't push extra spend where delivery is slow.",
  out: "Restock. Pause or cut ads on it so they don't send clicks to an out-of-stock page.",
  stuck: "If units have sat in transfer for weeks, open a Seller Support case with the shipment IDs and ASINs.",
};

export default async function StockPage({ params }: { params: BrandParams }) {
  const { brand: slug } = await params;
  const brand = await getBrandOr404(slug, "catalog_inventory");
  const clock = await brandClock(slug);
  const [stock, products] = await Promise.all([stockData(slug), data().products(slug, addDays(clock.through, -6), clock.through)]);
  const label = new Map(products.map((p) => [p.asin, (p.sku ?? "").split(" · ").at(-1) || p.asin]));
  const name = (asin: string) => label.get(asin) ?? asin;
  const adSpend = new Map(products.map((p) => [p.asin, p.cost]));
  const isAdmin = can(brand.access, "settings");

  const header = <PageHeader eyebrow="Products & market" title="Stock & Prime health" subtitle={`${brand.name} · where FBA stock sits, where orders ship, and how much search traffic sees fast delivery`} />;

  if (!stock.ready)
    return (
      <>
        {header}
        <Alert tone="warn" title="Seller Central isn't set up yet">
          Run <code>supabase/migrations/0012_seller_central.sql</code> in the Supabase SQL editor, then connect Seller Central in Settings.
        </Alert>
      </>
    );
  if (!stock.linked)
    return (
      <>
        {header}
        <Card>
          <Empty icon={<Boxes className="size-8" strokeWidth={1.5} />} title="Not connected to Seller Central yet">
            This page needs the brand&apos;s Seller Central data (FBA stock by fulfillment center, shipments by state, and Brand Analytics search data).{" "}
            {isAdmin ? (
              <Link href="/settings/seller-central" className="font-semibold text-brand-ink underline">
                Connect it in Settings → Seller Central
              </Link>
            ) : (
              "Ask an admin to connect it in Settings → Seller Central."
            )}
          </Empty>
        </Card>
      </>
    );

  const regional = regionalView(stock.stock, stock.shipments, stock.overrides);
  const trends = fastTrends(stock.weeks);
  const alerts = stockAlerts(regional, trends, stock.reserved, adSpend);
  const sellable = regional.reduce((s, a) => s + a.sellable, 0);
  const transitByAsin = new Map<string, number>();
  for (const r of stock.reserved) transitByAsin.set(r.asin, (transitByAsin.get(r.asin) ?? 0) + r.fcProcessing + r.fcTransfers);
  const stuck = regional.reduce((s, a) => s + a.inTransit, 0) + [...transitByAsin.values()].reduce((s, x) => s + x, 0);
  const gaps = regional.filter((a) => a.gaps.length).length;
  // Brand-level fast-delivery share: all ASINs' impressions together, last week vs the 4 weeks before.
  const weeksSorted = [...new Set(stock.weeks.map((w) => w.weekStart))].sort();
  const lastWeek = weeksSorted.at(-1);
  const sumWeek = (ws: string[]) => {
    const rows = stock.weeks.filter((w) => ws.includes(w.weekStart));
    const total = rows.reduce((s, w) => s + w.impressions.total, 0);
    const fast = rows.reduce((s, w) => s + w.impressions.sameDay + w.impressions.oneDay + w.impressions.twoDay, 0);
    return total ? fast / total : null;
  };
  const brandFast = lastWeek ? sumWeek([lastWeek]) : null;
  const brandBase = sumWeek(weeksSorted.slice(-5, -1));
  const stockAsOf = stock.stockDate ? shortDate(stock.stockDate) : "—";

  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap gap-2">
        <Pill dot tone="good">Seller Central linked</Pill>
        <Pill>Stock as of {stockAsOf}</Pill>
        <Pill>Search data: week of {lastWeek ? shortDate(lastWeek) : "—"}</Pill>
        <Pill>Orders: last 28 days</Pill>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi size="sm" label="Sellable FBA units" value={sellable.toLocaleString("en-US")} sub={`${regional.length} ASINs`} />
        <Kpi size="sm" label="ASINs missing a region" value={String(gaps)} sub={`No stock where ≥${Math.round(GAP_MIN_SHARE * 100)}% of its orders go`} />
        <Kpi
          size="sm"
          label="Fast-delivery impressions"
          value={pct(brandFast)}
          sub={`same-day + 1-day + 2-day · 4-week avg ${pct(brandBase)}`}
          delta={brandFast != null && brandBase ? (brandFast - brandBase) / brandBase : null}
        />
        <Kpi size="sm" label="Units moving / processing" value={stuck.toLocaleString("en-US")} sub="in transit between FCs or FC processing" />
      </div>

      <Card className="mt-4">
        <CardHeader title={`Needs action (${alerts.length})`} sub="Most urgent first; ASINs with ad spend rank higher" />
        {alerts.length === 0 ? (
          <p className="px-6 py-6 text-sm text-muted">No stock or fast-delivery problems found.</p>
        ) : (
          <ul className="divide-y divide-line">
            {alerts.slice(0, 20).map((a, i) => (
              <li key={i} className="flex items-start gap-3.5 px-6 py-4">
                <IconChip tone={a.severity === "bad" ? "bad" : "warn"}>{ALERT_ICON[a.kind]}</IconChip>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-ink">
                    {name(a.asin)} <span className="font-normal text-muted">· {a.asin}</span>
                  </div>
                  <div className="text-sm text-ink-2">{a.title}</div>
                  <div className="mt-0.5 text-xs text-muted">{a.detail}</div>
                  <div className="mt-1 text-xs font-semibold text-brand-ink">Next: {NEXT_STEP[a.kind]}</div>
                </div>
                {a.adSpend7d ? <Pill tone="brand">{money(a.adSpend7d)} ads · 7d</Pill> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title="Where the stock is vs where it sells" sub="Sellable units per region (red = no stock where ≥10% of its orders ship). Small line = share of the ASIN's orders shipped to that region." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-line bg-canvas text-[11px] font-bold tracking-[0.1em] text-muted uppercase">
                <th className="py-3 pr-3 pl-6 text-left">Product</th>
                <th className="px-3 text-right">Sellable</th>
                {REGIONS.map((r) => (
                  <th key={r} className="px-3 text-right">
                    {r}
                  </th>
                ))}
                <th className="px-3 text-right" title="Units shipped from a FC in another region than the customer's">
                  Shipped from afar
                </th>
                <th className="pr-6 text-right">Orders 28d</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {regional.map((a) => (
                <tr key={a.asin}>
                  <td className="py-2.5 pr-3 pl-6">
                    <div className="max-w-[220px] truncate font-semibold text-ink">{name(a.asin)}</div>
                    <div className="text-xs text-muted">{a.asin}</div>
                  </td>
                  <td className="px-3 text-right font-semibold tabular">{a.sellable.toLocaleString("en-US")}</td>
                  {REGIONS.map((r) => {
                    const share = a.demandTotal ? a.demand[r] / a.demandTotal : 0;
                    const gap = a.gaps.includes(r);
                    return (
                      <td key={r} className={cn("px-3 py-2 text-right tabular", gap && "bg-bad-soft")}>
                        <div className={cn("font-semibold", gap ? "text-bad" : a.byRegion[r] ? "text-ink" : "text-faint")}>{a.byRegion[r].toLocaleString("en-US")}</div>
                        <div className="text-[11px] text-muted">{share ? pct(share) : ""}</div>
                      </td>
                    );
                  })}
                  <td className={cn("px-3 text-right tabular", (a.crossRegionShare ?? 0) >= 0.4 && "font-semibold text-bad")}>{pct(a.crossRegionShare)}</td>
                  <td className="pr-6 text-right tabular">{a.demandTotal.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-6 py-3 text-xs text-muted">
          Regions: Pacific (WA OR CA NV AK HI) · Mountain (ID MT WY UT CO AZ NM) · Central (ND SD NE KS OK TX MN IA MO AR LA) · Midwest (WI IL MI IN OH KY) · Southeast (TN MS AL GA FL SC NC) ·
          Northeast (VA WV MD DE DC PA NJ NY CT RI MA VT NH ME). A FC&apos;s region comes from its airport-code prefix; admins can correct it in Settings → Seller Central.
        </p>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Fast delivery in search" sub="Share of search impressions shown with same-day, 1-day or 2-day delivery (Brand Analytics), last 8 weeks. A drop usually means lost Prime or stock far from shoppers." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-line bg-canvas text-[11px] font-bold tracking-[0.1em] text-muted uppercase">
                <th className="py-3 pr-3 pl-6 text-left">Product</th>
                <th className="px-3 text-left">Last 8 weeks</th>
                <th className="px-3 text-right">Last week</th>
                <th className="px-3 text-right">4-wk avg</th>
                <th className="px-3 text-right">Change</th>
                <th className="px-3 text-right">Impressions</th>
                <th className="pr-6 text-right">Ad spend 7d</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {trends.map((t) => {
                const drop = isFastDrop(t);
                return (
                  <tr key={t.asin} className={cn(drop && "bg-bad-soft/60")}>
                    <td className="py-2.5 pr-3 pl-6">
                      <div className="max-w-[220px] truncate font-semibold text-ink">{name(t.asin)}</div>
                      <div className="text-xs text-muted">{t.asin}</div>
                    </td>
                    <td className="px-3">
                      <div className="flex h-8 items-end gap-1" aria-label="Fast-delivery share by week">
                        {t.weeks.map((w) => (
                          <div
                            key={w.weekStart}
                            title={`${w.weekStart}: ${pct(w.share)}`}
                            className={cn("w-3 rounded-sm", w.share != null && t.baseline != null && t.baseline - w.share >= 0.15 ? "bg-bad" : "bg-brand")}
                            style={{ height: `${Math.max(2, Math.round((w.share ?? 0) * 32))}px` }}
                          />
                        ))}
                      </div>
                    </td>
                    <td className={cn("px-3 text-right font-semibold tabular", drop ? "text-bad" : "text-ink")}>{pct(t.last)}</td>
                    <td className="px-3 text-right tabular">{pct(t.baseline)}</td>
                    <td className={cn("px-3 text-right tabular", (t.change ?? 0) < 0 ? "text-bad" : "text-good")}>
                      {t.change == null ? "—" : `${t.change > 0 ? "+" : ""}${Math.round(t.change * 100)} pts`}
                    </td>
                    <td className="px-3 text-right tabular">{t.impressions.toLocaleString("en-US")}</td>
                    <td className="pr-6 text-right tabular">{money(adSpend.get(t.asin) ?? 0)}</td>
                  </tr>
                );
              })}
              {trends.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-6 text-center text-muted">
                    No Brand Analytics data yet (needs Brand Registry and the Brand Analytics role).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Stuck or moving stock" sub="Units not sellable yet: moving between fulfillment centers, or in FC processing" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-line bg-canvas text-[11px] font-bold tracking-[0.1em] text-muted uppercase">
                <th className="py-3 pr-3 pl-6 text-left">Product</th>
                <th className="px-3 text-right">Sellable</th>
                <th className="px-3 text-right">In transit between FCs</th>
                <th className="px-3 text-right">FC processing / transfer</th>
                <th className="pr-6 text-right">Not sellable yet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {regional
                .map((a) => ({ a, moving: a.inTransit + (transitByAsin.get(a.asin) ?? 0) }))
                .filter((x) => x.moving > 0)
                .sort((x, y) => y.moving - x.moving)
                .map(({ a, moving }) => (
                  <tr key={a.asin}>
                    <td className="py-2.5 pr-3 pl-6">
                      <div className="max-w-[260px] truncate font-semibold text-ink">{name(a.asin)}</div>
                      <div className="text-xs text-muted">{a.asin}</div>
                    </td>
                    <td className="px-3 text-right tabular">{a.sellable.toLocaleString("en-US")}</td>
                    <td className="px-3 text-right tabular">{a.inTransit.toLocaleString("en-US")}</td>
                    <td className="px-3 text-right tabular">{(transitByAsin.get(a.asin) ?? 0).toLocaleString("en-US")}</td>
                    <td className={cn("pr-6 text-right font-semibold tabular", moving / (moving + a.sellable) >= 0.3 ? "text-bad" : "text-ink")}>{pct(moving / (moving + a.sellable || 1))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Zip-code spot checks" sub="Amazon has no API for the delivery promise by zip: open the product page with a zip from a weak region and log what it showed." />
        <ZipCheckForm brand={slug} today={clock.today} asins={regional.map((a) => ({ asin: a.asin, label: `${name(a.asin)} · ${a.asin}` }))} />
        {stock.zipChecks.length > 0 && (
          <ul className="divide-y divide-line border-t border-line">
            {stock.zipChecks.slice(0, 30).map((z) => (
              <li key={z.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-2.5 text-sm">
                <span className="w-24 text-muted tabular">{shortDate(z.checkedOn)}</span>
                <span className="w-52 truncate font-semibold text-ink">{name(z.asin)}</span>
                <span className="w-16 tabular">{z.zip}</span>
                <span className="w-28">{z.deliveryDays == null ? "—" : `${z.deliveryDays} day${z.deliveryDays === 1 ? "" : "s"}`}</span>
                <span className="w-24">{z.prime == null ? "—" : z.prime ? <Pill tone="good">Prime</Pill> : <Pill tone="bad">No Prime</Pill>}</span>
                <span className="flex-1 text-muted">{z.note}</span>
                <span className="text-xs text-faint">{z.author}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Sources: Seller Central reports (inventory ledger by fulfillment center, reserved inventory, Amazon-fulfilled shipments, Brand Analytics Search Catalog Performance). Shipments keep only
        the date, SKU, state and shipping FC; no customer details are stored. Sponsored Products can&apos;t target by region, so act on these with inbound planning and spend, not geo-targeting.
      </p>
    </>
  );
}


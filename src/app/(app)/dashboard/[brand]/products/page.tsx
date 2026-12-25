import { Card, Kpi, PageHeader } from "@/components/ui";
import { RangePicker } from "@/components/date-range";
import { DataTable } from "@/components/data-table";
import { SalesViewSwitch } from "@/components/sales-view";
import { SalesNote } from "@/components/sales-notes";
import { AD_TOTALS } from "@/lib/table-totals";
import { data } from "@/lib/data";
import { money, pct } from "@/lib/format";
import { pickInfo, productLabel } from "@/lib/products/rules";
import { acos, change, sum, tacos, withRatios } from "@/lib/metrics";
import { withProductSales } from "@/lib/sales/products";
import { organicSales, organicShare, salesLabel, salesOf } from "@/lib/sales/view";
import { brandRange, chosenSalesView, customParams, getBrandOr404, param, rangeLabel, type BrandParams, type SearchParams } from "@/lib/page";

export default async function ProductsPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "products");
  const range = await brandRange(slug, param(sp, "range"), 30, customParams(sp));
  const [adsNow, adsPrev, soldNow, soldPrev, status, chosen, info] = await Promise.all([
    data().products(slug, range.from, range.to),
    data().products(slug, range.prevFrom, range.prevTo),
    data().productSales(slug, range.from, range.to),
    data().productSales(slug, range.prevFrom, range.prevTo),
    data().brandStatus(slug),
    chosenSalesView(),
    data().productInfo(slug).then(pickInfo),
  ]);
  const now = withProductSales(adsNow, soldNow);
  const prev = withProductSales(adsPrev, soldPrev);
  const hasTotals = soldNow.length > 0;
  const view = hasTotals ? chosen : "ad";
  const waiting = hasTotals ? now.filter((p) => p.totalSales == null).length : 0;
  const prevBy = new Map(prev.map((p) => [p.asin, p]));
  const t = sum(now);
  const tp = sum(prev);

  return (
    <>
      <PageHeader
        eyebrow="Products & market"
        title="Product performance"
        subtitle={`${brand.name} · ${hasTotals ? "all products" : "advertised ASINs"}, ads = Sponsored Products · ${rangeLabel(range)}`}
        right={
          <>
            <SalesViewSwitch value={view} available={hasTotals} />
            <RangePicker basePath={`/dashboard/${slug}/products`} range={range} maxDate={range.through} />
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Advertised ASINs" value={String(now.filter((p) => p.cost > 0).length)} />
        <Kpi label="Ad spend" value={money(t.cost)} delta={change(t.cost, tp.cost)} invert />
        <Kpi label={salesLabel(view)} value={money(salesOf(t, view))} delta={change(salesOf(t, view), salesOf(tp, view))} sub={waiting ? `${waiting} product${waiting === 1 ? "" : "s"} not read from Amazon yet` : undefined} />
        <Kpi label="ACOS" value={pct(acos(t))} delta={change(acos(t), acos(tp))} invert />
        <Kpi label="TACOS" value={pct(tacos(t))} delta={change(tacos(t), tacos(tp))} invert />
      </div>
      <Card className="mt-6">
        <DataTable
          searchKeys={["name", "asin", "sku"]}
          exportName={`${slug}-products-${range.from}-${range.to}`}
          defaultSort={{ key: view === "ad" ? "sales" : `${view}Sales`, dir: "desc" }}
          totals={AD_TOTALS}
          columns={[
            { key: "name", label: "Product", hrefKey: "amazon", width: "320px" },
            { key: "asin", label: "ASIN", hrefKey: "amazon", nowrap: true },
            { key: "sku", label: "SKU", nowrap: true },
            { key: "clicks", label: "Clicks", format: "int" },
            { key: "cost", label: "Spend", format: "money" },
            { key: "orders", label: "Ad orders", format: "int" },
            { key: "sales", label: "Ad sales", format: "money" },
            { key: "organicSales", label: "Organic sales", format: "money" },
            { key: "totalSales", label: "Total sales", format: "money" },
            { key: "viewDelta", label: `Δ ${salesLabel(view)}`, format: "delta", tone: "up" },
            { key: "organicShare", label: "Organic share", format: "pct" },
            { key: "tacos", label: "TACOS", format: "pct" },
            { key: "acos", label: "ACOS", format: "pct" },
            { key: "acosDelta", label: "Δ ACOS", format: "delta", tone: "down" },
            { key: "cvr", label: "CVR", format: "pct" },
          ]}
          rows={now.map((p) => {
            const b = prevBy.get(p.asin);
            // Demo SKUs carry the product's name after a dot; real ones don't.
            const sku = p.sku?.split(" · ")[0] || null;
            const label = productLabel(p.asin, sku, info.get(p.asin), brand.countries);
            return {
              ...withRatios(p),
              asin: p.asin,
              sku,
              name: label.name,
              amazon: label.amazon,
              salesPrev: b?.sales ?? 0,
              costPrev: b?.cost ?? 0,
              organicSales: organicSales(p),
              organicShare: organicShare(p),
              tacos: tacos(p),
              viewSales: salesOf(p, view),
              viewPrev: b ? salesOf(b, view) : view === "ad" ? 0 : null,
              viewDelta: change(salesOf(p, view), b && salesOf(b, view)),
              acosDelta: b ? change(acos(p), acos(b)) : null,
            };
          })}
        />
      </Card>
      <SalesNote status={hasTotals ? { ready: true, note: null } : status.sales.note ? status.sales : { ready: false, note: "Total sales for these dates are still being read from Amazon, one product at a time." }} className="mt-3" />
      {hasTotals && (
        <p className="mt-1 text-xs text-faint">
          Per product, ads means Sponsored Products: Amazon doesn&apos;t split Sponsored Brands and Display sales by product, so those count as organic here.
        </p>
      )}
    </>
  );
}

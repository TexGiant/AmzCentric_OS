import Link from "next/link";
import { ArrowRight, Tags } from "lucide-react";
import { Card, CardHeader, Delta, Empty, Eyebrow, Figure, NavyPanel, NavyStat, PageHeader, RangeTabs, buttonClass, cn } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { SalesViewSwitch } from "@/components/sales-view";
import { SalesNote } from "@/components/sales-notes";
import { AD_TOTALS } from "@/lib/table-totals";
import { requireAccess } from "@/lib/access";
import { data } from "@/lib/data";
import { isAdmin } from "@/lib/rbac";
import { resolveRange, shortDate } from "@/lib/dates";
import { money, pct } from "@/lib/format";
import { acos, change, sum, tacos } from "@/lib/metrics";
import { organicSales, salesLabel, salesOf, viewFor } from "@/lib/sales/view";
import { brandClock, chosenSalesView, param, rangeLabel, type SearchParams } from "@/lib/page";

export default async function AllBrandsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const access = await requireAccess();
  const ds = data();
  const brands = await ds.listBrands(); // only the brands this person may see
  // One period for every brand: ends on the last day all brands have reports for.
  const clocks = await Promise.all(brands.map((b) => brandClock(b.slug)));
  const through = clocks.length ? clocks.map((c) => c.through).sort()[0] : undefined;
  const latest = clocks.length ? clocks.map((c) => c.yesterday).sort().at(-1)! : null;
  const range = { ...resolveRange(param(sp, "range"), 30, through), pending: latest && through && through < latest ? latest : null };

  if (!brands.length) {
    return (
      <>
        <PageHeader eyebrow="Portfolio" title="All brands" />
        <Card>
          {isAdmin(access) ? (
            <Empty icon={<Tags className="size-8" strokeWidth={1.5} />} title="No brands yet">
              Create a brand, connect an Amazon Ads account, then assign its profiles to the brand.
              <div className="mt-4">
                <Link href="/settings/brands" className={buttonClass.primary}>
                  Set up brands
                </Link>
              </div>
            </Empty>
          ) : (
            <Empty icon={<Tags className="size-8" strokeWidth={1.5} />} title="No brands assigned to you yet">
              Ask an admin to add you to your brands in Settings → Team.
            </Empty>
          )}
        </Card>
      </>
    );
  }

  const rows = await Promise.all(
    brands.map(async (b) => {
      const series = await ds.brandDaily(b.slug, range.prevFrom, range.to);
      const now = sum(series.filter((d) => d.date >= range.from));
      const prev = sum(series.filter((d) => d.date < range.from));
      return { b, now, prev };
    }),
  );
  const view = await chosenSalesView();
  const total = sum(rows.map((r) => r.now));
  const totalPrev = sum(rows.map((r) => r.prev));
  // Total, organic and TACOS come from the brands that have total sales, compared like with like.
  const covered = rows.filter((r) => r.now.totalSales != null);
  const full = sum(covered.map((r) => r.now));
  const fullPrev = sum(covered.map((r) => r.prev));
  const partOf = covered.length && covered.length < rows.length ? ` · ${covered.length} of ${rows.length} brands` : "";

  return (
    <>
      <PageHeader
        eyebrow="Portfolio"
        title="All brands"
        subtitle={`${brands.length} brands · ${rangeLabel(range)} vs the ${range.days} days before`}
        right={
          <>
            <SalesViewSwitch value={view} available={covered.length > 0} />
            <RangeTabs basePath="/dashboard" current={range.days} />
          </>
        }
      />

      <NavyPanel className="p-6 sm:p-8">
        <Eyebrow onDark>Portfolio · {range.days} days</Eyebrow>
        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-3">
          <NavyStat label={`Total sales${partOf}`} value={money(full.totalSales)} delta={change(full.totalSales, fullPrev.totalSales)} />
          <NavyStat label="Ad sales" value={money(total.sales)} delta={change(total.sales, totalPrev.sales)} />
          <NavyStat label={`Organic sales${partOf}`} value={money(organicSales(full))} delta={change(organicSales(full), organicSales(fullPrev))} />
          <NavyStat label="Ad spend" value={money(total.cost)} delta={change(total.cost, totalPrev.cost)} invert />
          <NavyStat label="ACOS" value={pct(acos(total))} delta={change(acos(total), acos(totalPrev))} invert />
          <NavyStat label={`TACOS${partOf}`} value={pct(tacos(full))} delta={change(tacos(full), tacos(fullPrev))} invert />
        </div>
      </NavyPanel>
      <SalesNote
        status={{
          ready: covered.length > 0,
          note: covered.length < rows.length ? `No total sales for these dates: ${rows.filter((r) => r.now.totalSales == null).map((r) => r.b.name).join(", ")}. Each brand's overview says why.` : null,
        }}
      />

      <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map(({ b, now, prev }) => (
          <Link key={b.slug} href={`/dashboard/${b.slug}?range=${range.days}`} className="group">
            <Card className="h-full p-6 transition-[transform,box-shadow,border-color] duration-200 group-hover:-translate-y-0.5 group-hover:border-line-strong group-hover:shadow-raised">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[17px] font-bold text-ink">{b.name}</div>
                  <div className="text-xs text-muted">
                    {b.profileCount} profile{b.profileCount === 1 ? "" : "s"} · {b.countries.join(", ") || "no marketplaces"}
                  </div>
                </div>
                <ArrowRight className="size-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand-ink" strokeWidth={1.5} />
              </div>
              <div className="mt-5 flex flex-wrap justify-between gap-x-4 gap-y-3 border-t border-line pt-4">
                <Mini label={salesLabel(viewFor(now, view))} value={money(salesOf(now, viewFor(now, view)))} delta={change(salesOf(now, viewFor(now, view)), salesOf(prev, viewFor(now, view)))} long={long(now)} />
                <Mini label="Spend" value={money(now.cost)} delta={change(now.cost, prev.cost)} invert long={long(now)} />
                <Mini label="ACOS" value={pct(acos(now))} delta={change(acos(now), acos(prev))} invert long={long(now)} />
              </div>
            </Card>
          </Link>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader title="Brand comparison" />
        <DataTable
          exportName={`brands-${range.from}-${range.to}`}
          defaultSort={{ key: "cost", dir: "desc" }}
          totals={AD_TOTALS}
          columns={[
            { key: "name", label: "Brand" },
            { key: "cost", label: "Spend", format: "money" },
            { key: "sales", label: "Ad sales", format: "money" },
            { key: "organicSales", label: "Organic sales", format: "money" },
            { key: "totalSales", label: "Total sales", format: "money" },
            { key: "viewDelta", label: `Δ ${salesLabel(covered.length ? view : "ad")}`, format: "delta", tone: "up" },
            { key: "acos", label: "ACOS", format: "pct" },
            { key: "tacos", label: "TACOS", format: "pct" },
            { key: "orders", label: "Ad orders", format: "int" },
          ]}
          rows={rows.map(({ b, now, prev }) => ({
            name: b.name,
            ...now,
            organicSales: organicSales(now),
            viewSales: salesOf(now, covered.length ? view : "ad"),
            viewPrev: salesOf(prev, covered.length ? view : "ad"),
            viewDelta: change(salesOf(now, covered.length ? view : "ad"), salesOf(prev, covered.length ? view : "ad")),
            acos: acos(now),
            tacos: tacos(now),
          }))}
        />
      </Card>
    </>
  );
}

/** Six-figure amounts ($100,000.00+) get a smaller size so a card's three figures stay on one line. */
const long = (t: { sales: number; cost: number; totalSales?: number | null }) => Math.max(t.sales, t.cost, t.totalSales ?? 0) >= 100_000;

function Mini({ label, value, delta, invert, long }: { label: string; value: string; delta: number | null; invert?: boolean; long?: boolean }) {
  return (
    <div className="whitespace-nowrap">
      <div className="text-xs font-semibold text-muted">{label}</div>
      <div className={cn("mt-1 font-display font-bold text-ink tabular", long ? "text-[14px]" : "text-[16px]")}>
        <Figure value={value} />
      </div>
      <Delta value={delta} invert={invert} />
    </div>
  );
}

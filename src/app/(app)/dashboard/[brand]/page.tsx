import Link from "next/link";
import { AlertTriangle, Boxes, CheckCircle2, Clock, History, TrendingDown, TrendingUp } from "lucide-react";
import { Card, CardHeader, IconChip, Kpi, PageHeader, Pill } from "@/components/ui";
import { Legend, ORGANIC, SalesSpendChart } from "@/components/charts";
import { DataTable } from "@/components/data-table";
import { SalesViewSwitch } from "@/components/sales-view";
import { SalesNote, SalesSplit } from "@/components/sales-notes";
import { AD_TOTALS } from "@/lib/table-totals";
import { changeStore } from "@/lib/changes/store";
import { fastTrends, regionalView, stockAlerts } from "@/lib/stock/rules";
import { stockData } from "@/lib/stock/store";
import { data } from "@/lib/data";
import { addDays, daysInMonth, eachDay, hourInTz, monthStart, shortDate, todayInTz } from "@/lib/dates";
import { int, money, pct } from "@/lib/format";
import { acos, change, sum, tacos, type Totals } from "@/lib/metrics";
import { attentionItems, type Insight } from "@/lib/insights";
import { dayFromHours } from "@/lib/sales/rules";
import { organicSales, salesLabel, salesOf, viewFor } from "@/lib/sales/view";
import { chosenSalesView, getBrandOr404, type BrandParams } from "@/lib/page";
import { can } from "@/lib/rbac";

export default async function BrandOverview({ params }: { params: BrandParams }) {
  const { brand: slug } = await params;
  const brand = await getBrandOr404(slug, "overview");
  const ds = data();

  // "Today" is today in the marketplace's timezone (Amazon Ads console uses the same).
  const status = await ds.brandStatus(slug);
  const today = todayInTz(status.timezone);
  const to = addDays(today, -1);
  const from = addDays(to, -59);
  const month = monthStart(to);

  // Hourly Stream data only feeds the "Today" card (and a late yesterday): if it fails or
  // times out, show the rest of the overview instead of an error page.
  const hourlyOrNull = (day: string) =>
    ds.hourly(slug, day).catch((e: unknown) => {
      console.error(`overview: hourly data for ${slug} on ${day} failed`, e);
      return null;
    });
  // Amazon changes from the last 14 days not yet in the Action Log (0 before migration 0011).
  const unloggedChanges = can(brand.access, "actions.view", slug)
    ? changeStore()
        .openCount(slug, addDays(today, -13))
        .catch((e: unknown) => {
          console.error(`overview: change history count for ${slug} failed`, e);
          return 0;
        })
    : Promise.resolve(0);
  // Urgent stock / fast-delivery problems from Seller Central (none when not linked or before migration 0012).
  const stockAlertCount = can(brand.access, "catalog_inventory", slug)
    ? stockData(slug)
        .then((s) => (s.linked ? stockAlerts(regionalView(s.stock, s.shipments, s.overrides), fastTrends(s.weeks), s.reserved).filter((a) => a.severity === "bad") : []))
        .catch((e: unknown) => {
          console.error(`overview: stock alerts for ${slug} failed`, e);
          return [];
        })
    : Promise.resolve([]);
  // Total sales by hour, for the same card and the same late day.
  const hourlySales = ds.hourlySales(slug, to, today).catch((e: unknown) => {
    console.error(`overview: hourly total sales for ${slug} failed`, e);
    return [];
  });
  const [reported, hourlyToday, hourlyYesterday, campaignsNow, campaignsPrev, goal, actions, unlogged, stockBad, soldByHour, view] = await Promise.all([
    ds.brandDaily(slug, from, to),
    hourlyOrNull(today),
    hourlyOrNull(to),
    ds.campaigns(slug, addDays(to, -6), to),
    ds.campaigns(slug, addDays(to, -13), addDays(to, -7)),
    ds.goal(slug, month),
    ds.actions(slug, 50),
    unloggedChanges,
    stockAlertCount,
    hourlySales,
    chosenSalesView(),
  ]);

  // One entry per calendar day, so "Yesterday" is always yesterday's date even when a
  // report is late. If yesterday's report isn't in yet, use its Marketing Stream hourly
  // totals as a preliminary figure (replaced by the report once it lands).
  const byDate = new Map(reported.map((d) => [d.date, d]));
  const yesterdayPending = !byDate.has(to);
  if (yesterdayPending && hourlyYesterday) {
    byDate.set(to, {
      date: to,
      ...sum(hourlyYesterday.map((h) => ({ ...h, units: 0 }))),
      totalSales: dayFromHours(soldByHour, to),
    });
  }
  const daily = eachDay(from, to).map(
    (date) => byDate.get(date) ?? { date, impressions: 0, clicks: 0, cost: 0, sales: 0, orders: 0, units: 0, totalSales: null },
  );
  const win = (days: number, offset = 0) => sum(daily.slice(daily.length - days - offset, daily.length - offset));
  const nowHour = hourInTz(status.timezone);
  const live = sum((hourlyToday ?? []).map((h) => ({ ...h, units: 0 })));
  const liveCompare = sum((hourlyYesterday ?? []).filter((h) => h.hour <= nowHour).map((h) => ({ ...h, units: 0 })));
  // Total sales so far today cover finished hours only; compare them with the same hours yesterday.
  const soldToday = soldByHour.filter((h) => h.date === today);
  const lastSoldHour = soldToday.at(-1)?.hour ?? -1;
  if (soldToday.length) {
    live.totalSales = soldToday.reduce((a, h) => a + h.sales, 0);
    liveCompare.totalSales = soldByHour.filter((h) => h.date === to && h.hour <= lastSoldHour).reduce((a, h) => a + h.sales, 0);
  }
  const liveMissing = !hourlyToday || !hourlyYesterday;

  const cards: Array<{ label: string; now: Totals; prev: Totals; live?: boolean; preliminary?: boolean; missing?: string }> = [
    { label: `Today · ${shortDate(today)}`, now: live, prev: liveCompare, live: true, missing: liveMissing ? "Live data didn't load. Refresh in a minute." : undefined },
    { label: `Yesterday · ${shortDate(to)}`, now: win(1), prev: win(1, 7), preliminary: yesterdayPending },
    { label: "7 days", now: win(7), prev: win(7, 7), preliminary: yesterdayPending },
    { label: "14 days", now: win(14), prev: win(14, 14), preliminary: yesterdayPending },
    { label: "30 days", now: win(30), prev: win(30, 30), preliminary: yesterdayPending },
  ];

  const mtd = sum(daily.filter((d) => d.date >= month));
  const insights = attentionItems({
    daily,
    campaignsNow,
    campaignsPrev,
    goal,
    monthToDate: mtd,
    dayOfMonth: Number(to.slice(8, 10)),
    daysInMonth: daysInMonth(to),
  });

  const chartFrom = addDays(to, -29);
  const markers = actions
    .filter((a) => a.actionDate >= chartFrom && a.actionDate <= to)
    .slice(0, 4)
    .map((a) => ({ date: a.actionDate, label: a.category }));
  const chartDays = daily.slice(-30);
  // The trend shows total or organic only when every day has it; a gap would look like a drop.
  const hasTotal = chartDays.every((d) => d.totalSales != null);
  const chartView = hasTotal ? view : "ad";

  return (
    <>
      <PageHeader
        eyebrow="Client workspace"
        title={brand.name}
        right={
          <>
            <SalesViewSwitch value={view} available={cards.some((c) => c.now.totalSales != null)} />
            <Pill dot tone={status.profiles ? "good" : "bad"}>
              Ads: {status.profiles ? `${status.profiles} profile${status.profiles === 1 ? "" : "s"}` : "not connected"}
            </Pill>
            <Pill dot tone={status.streamLastHour ? "good" : "warn"}>
              Stream: {status.streamLastHour ? `live · ${timeAgo(status.streamLastHour)}` : "no data"}
            </Pill>
            <Pill dot tone={status.spApiConnected ? "good" : "neutral"}>
              Seller Central: {status.spApiConnected ? "connected" : "pending"}
            </Pill>
            <Pill>Data through {status.dataThrough ? shortDate(status.dataThrough) : "—"}</Pill>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {cards.map((c) => (
          <Kpi
            key={c.label}
            label={c.label}
            highlight={c.live}
            badge={
              c.live && !c.missing ? (
                <Pill tone="good" dot>
                  Live
                </Pill>
              ) : c.preliminary && c.label.startsWith("Yesterday") ? (
                <Pill tone="warn" dot>
                  Preliminary
                </Pill>
              ) : undefined
            }
            value={c.missing ? "—" : money(salesOf(c.now, viewFor(c.now, view)))}
            unit={c.missing ? undefined : salesLabel(viewFor(c.now, view)).toLowerCase()}
            sub={
              c.missing ?? (
                <>
                  Spend {money(c.now.cost)} · {int(c.now.clicks)} clicks · ACOS {pct(acos(c.now))}
                  {c.now.totalSales != null && (
                    <>
                      {" "}
                      · TACOS {pct(tacos(c.now))}
                      <span className="mt-1 block">
                        <SalesSplit t={c.now} headline={view} />
                      </span>
                    </>
                  )}
                </>
              )
            }
            delta={c.missing ? undefined : change(salesOf(c.now, viewFor(c.now, view)), salesOf(c.prev, viewFor(c.now, view)))}
          />
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        &ldquo;Today&rdquo; is live hourly Marketing Stream data in the marketplace&apos;s timezone, compared with yesterday at the same hour.
        {yesterdayPending && (
          <>
            {" "}
            <span className="font-semibold text-warn-ink">
              {shortDate(to)}&apos;s Amazon report hasn&apos;t arrived yet, so yesterday uses hourly Stream data for now; it updates automatically once the report lands.
            </span>
          </>
        )}
      </p>
      <SalesNote status={status.sales} className="mt-1" />

      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Performance trend · 30 days"
            right={
              <Legend
                items={[
                  ...(chartView === "total"
                    ? [
                        { label: "Ad sales", color: "var(--color-series-sales)" },
                        { label: "Organic sales (stacked: top edge = total)", color: ORGANIC },
                      ]
                    : [{ label: salesLabel(chartView), color: chartView === "organic" ? ORGANIC : "var(--color-series-sales)" }]),
                  { label: "Ad spend", color: "var(--color-series-spend)" },
                ]}
              />
            }
          />
          <div className="px-3 pt-5 pb-4">
            <SalesSpendChart
              data={chartDays.map((d) => ({ date: d.date, cost: d.cost, sales: chartView === "organic" ? organicSales(d) : d.sales, organic: organicSales(d) }))}
              salesLabel={salesLabel(chartView)}
              organic={chartView === "organic"}
              split={chartView === "total"}
              markers={markers}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title={`Attention required (${insights.filter((i) => i.tone !== "good").length + (unlogged ? 1 : 0) + (stockBad.length ? 1 : 0)})`} />
          <ul className="divide-y divide-line">
            {unlogged > 0 && (
              <li>
                <Link href={`/dashboard/${slug}/changes`} className="flex items-center gap-3.5 px-6 py-4 hover:bg-canvas">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-bad-soft text-bad">
                    <History className="size-[18px]" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-ink">
                      {unlogged} Amazon change{unlogged === 1 ? "" : "s"} not logged
                    </div>
                    <div className="truncate text-xs text-muted">Mandatory: add them to the Action Log or mark them not needed →</div>
                  </div>
                </Link>
              </li>
            )}
            {stockBad.length > 0 && (
              <li>
                <Link href={`/dashboard/${slug}/inventory`} className="flex items-center gap-3.5 px-6 py-4 hover:bg-canvas">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-bad-soft text-bad">
                    <Boxes className="size-[18px]" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-ink">
                      {stockBad.length} stock / fast-delivery problem{stockBad.length === 1 ? "" : "s"}
                    </div>
                    <div className="truncate text-xs text-muted">{stockBad[0].title} →</div>
                  </div>
                </Link>
              </li>
            )}
            {insights.length === 0 && !unlogged && !stockBad.length && (
              <li className="flex items-center gap-3 px-6 py-5 text-sm text-muted">
                <CheckCircle2 className="size-5 text-good" strokeWidth={1.5} /> Nothing unusual this week.
              </li>
            )}
            {insights.map((i, idx) => (
              <li key={idx} className="flex items-center gap-3.5 px-6 py-4">
                <InsightIcon insight={i} />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink">{i.title}</div>
                  <div className="truncate text-xs text-muted">{i.detail}</div>
                </div>
              </li>
            ))}
          </ul>
          {can(brand.access, "what_changed", slug) && (
            <div className="border-t border-line px-6 py-3.5 text-sm">
              <Link href={`/dashboard/${slug}/what-changed`} className="font-semibold text-brand-ink hover:underline">
                See what changed →
              </Link>
            </div>
          )}
        </Card>
      </div>

      {can(brand.access, "campaigns", slug) && (
      <Card className="mt-4">
        <CardHeader
          title="Top campaigns · last 7 days"
          right={
            <Link href={`/dashboard/${slug}/campaigns?range=7`} className="text-xs font-semibold text-brand-ink hover:underline">
              All campaigns →
            </Link>
          }
        />
        <DataTable
          defaultSort={{ key: "cost", dir: "desc" }}
          pageSize={8}
          totals={{ ...AD_TOTALS, label: "All campaigns" }}
          columns={[
            { key: "name", label: "Campaign" },
            { key: "adProduct", label: "Type", badge: { SP: "brand", SB: "info", SD: "neutral" } },
            { key: "cost", label: "Spend", format: "money" },
            { key: "sales", label: "Ad sales", format: "money" },
            { key: "acos", label: "ACOS", format: "pct" },
            { key: "acosDelta", label: "Δ ACOS", format: "delta", tone: "down" },
            { key: "orders", label: "Orders", format: "int" },
          ]}
          rows={campaignsNow.map((c) => {
            const p = campaignsPrev.find((x) => x.campaignId === c.campaignId);
            return { ...c, acos: acos(c), salesPrev: p?.sales ?? 0, costPrev: p?.cost ?? 0, acosDelta: p ? change(acos(c), acos(p)) : null };
          })}
        />
      </Card>
      )}
    </>
  );
}

function InsightIcon({ insight }: { insight: Insight }) {
  if (insight.tone === "good") return <IconChip tone="good"><TrendingUp strokeWidth={1.5} /></IconChip>;
  if (insight.kind === "acos") return <IconChip tone="bad"><TrendingUp strokeWidth={1.5} /></IconChip>;
  if (insight.kind === "cvr") return <IconChip tone="warn"><TrendingDown strokeWidth={1.5} /></IconChip>;
  if (insight.kind === "pace") return <IconChip><Clock strokeWidth={1.5} /></IconChip>;
  return <IconChip tone="warn"><AlertTriangle strokeWidth={1.5} /></IconChip>;
}

function timeAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 90) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

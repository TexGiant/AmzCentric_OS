import Link from "next/link";
import { Coins } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { RangePicker } from "@/components/date-range";
import { CostsForm, DeleteExpense, ExpenseForm, PasteCostsForm } from "@/components/profit-forms";
import { Alert, Card, CardHeader, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { daysBetween, shortDate } from "@/lib/dates";
import { money, pct } from "@/lib/format";
import { brandRange, customParams, getBrandOr404, param, rangeLabel, type BrandParams, type SearchParams } from "@/lib/page";
import { EXPENSE_CATEGORIES, currentCost, expenseInRange, goalText } from "@/lib/profit/rules";
import { profitData } from "@/lib/profit/store";
import { can } from "@/lib/rbac";

export const metadata = { title: "Profit" };

export default async function ProfitPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "fees");
  const range = await brandRange(slug, param(sp, "range"), 30, customParams(sp));
  const d = await profitData(slug, range);
  const days = daysBetween(range.from, range.to) + 1;

  const header = (
    <PageHeader
      eyebrow="Products & market"
      title="Profit"
      subtitle={`${brand.name} · after Amazon, ads, product cost and other expenses · ${rangeLabel(range)}`}
      right={<RangePicker basePath={`/dashboard/${slug}/profit`} range={range} maxDate={range.through} />}
    />
  );
  if (d.charges === "needs_migration" || !d.ready)
    return (
      <>
        {header}
        <Alert tone="warn" title="Setup needed">
          Run{" "}
          {[d.charges === "needs_migration" && "0017_amazon_charges.sql", !d.ready && "0019_profit.sql"].filter(Boolean).map((f, i) => (
            <span key={String(f)}>
              {i > 0 && ", then "}
              <code>supabase/migrations/{f}</code>
            </span>
          ))}{" "}
          in the Supabase SQL editor.
        </Alert>
      </>
    );
  if (d.charges !== "ready")
    return (
      <>
        {header}
        <Card>
          <Empty icon={<Coins className="size-8" strokeWidth={1.5} />} title={d.charges === "not_linked" ? "Not connected to Seller Central yet" : "This marketplace isn't supported yet"}>
            {d.charges === "unsupported" ? (
              "Ask for it to be added, so its charges are read in the right currency."
            ) : can(brand.access, "settings") ? (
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

  const p = d.profit;
  const missing = p.missingCost.length;
  const allDays = d.daysRead >= days;
  const complete = !missing && allDays;
  const name = (sku: string) => d.products.get(sku)?.name ?? "";
  const belowGoal = p.skus.filter((s) => s.goalMet === false).length;
  const withGoal = p.skus.filter((s) => s.goalMet != null).length;
  const costRows = [...new Set([...p.skus.map((s) => s.sku), ...d.entered.costs.map((c) => c.sku), ...d.entered.goals.map((g) => g.sku), ...d.unmatched])]
    .map((sku) => {
      const cost = currentCost(d.entered.costs, sku, range.through);
      return { sku, name: name(sku), units: p.skus.find((s) => s.sku === sku)?.units ?? 0, cost: cost ? String(cost.unitCost) : "", goal: goalText(d.entered.goals.find((g) => g.sku === sku) ?? null) };
    })
    .sort((a, b) => Number(!!a.cost) - Number(!!b.cost) || b.units - a.units);
  const noData = d.daysRead === 0;

  const lines: Array<[string, number]> = [
    ["Sales posted by Amazon, after discounts", p.sales],
    ["Refunded to buyers", p.refunds],
    ["Amazon fees", -p.fees],
    ["Reimbursed by Amazon", p.reimbursed],
    ["Advertising", -p.ads],
    [missing ? `Product cost (${missing} missing)` : "Product cost", -p.productCost],
    ["Other expenses", -p.expenses],
  ];

  return (
    <>
      {header}
      {d.problem && (
        <Alert tone="warn" title="Amazon's charges aren't up to date">
          See{" "}
          <Link href={`/dashboard/${slug}/fees`} className="font-semibold underline">
            Amazon fees
          </Link>{" "}
          for what went wrong.
        </Alert>
      )}
      {!complete && (
        <Alert tone="warn" title={noData ? "No Amazon charges loaded for these dates yet" : "This isn't the final profit yet"}>
          <ul className="list-disc pl-4">
            {!allDays && (
              <li>
                {d.daysRead} of {days} days of Amazon charges are loaded.
              </li>
            )}
            {missing > 0 && (
              <li>
                {missing} product{missing > 1 ? "s have" : " has"} no cost, so real profit is lower than shown. Add {missing > 1 ? "them" : "it"} under{" "}
                <a href="#costs" className="font-semibold underline">
                  Product costs
                </a>
                .
              </li>
            )}
          </ul>
        </Alert>
      )}
      {d.sharedAccount && (
        <Alert tone="info" title="Several brands sell through this seller account">
          A product counts as {brand.name}&apos;s when this brand advertised it in the last 90 days or has a cost entered here. Storage and other account-wide charges are split by sales.
          {d.unmatched.length > 0 && ` ${d.unmatched.length} product${d.unmatched.length > 1 ? "s match" : " matches"} no brand and ${d.unmatched.length > 1 ? "are" : "is"} left out: enter a cost below for the ones that are ${brand.name}'s.`}
        </Alert>
      )}
      {brand.countries.length > 1 && (
        <Alert tone="info" title={`Ad spend covers ${brand.countries.join(" and ")}`}>
          Amazon&apos;s charges here are for one marketplace ({d.currency}), but this brand&apos;s ad spend is for all of its countries together, so profit may be a little understated.
        </Alert>
      )}

      {!noData && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label={complete ? "Profit" : "Profit so far"} badge={complete ? undefined : <Pill tone="warn">Incomplete</Pill>} value={money(p.profit)} sub={`in ${d.currency}`} highlight />
            <Kpi label={complete ? "Margin" : "Margin so far"} value={pct(p.sales > 0 ? p.profit / p.sales : null)} sub={`of ${money(p.sales)} sales`} />
            <Kpi label="Below profit goal" value={withGoal ? `${belowGoal} of ${withGoal}` : "—"} sub={withGoal ? "products with a goal and a cost" : "No goals to check yet"} />
            <Kpi label="Missing a cost" value={String(missing)} sub={missing ? "no profit shown for these" : "every product has one"} />
          </div>

          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card>
              <CardHeader title="From sales to profit" />
              <dl className="divide-y divide-line px-6 text-sm">
                {lines.map(([label, v]) => (
                  <div key={label} className="flex justify-between gap-4 py-2.5">
                    <dt className="text-ink-2">{label}</dt>
                    <dd className="font-semibold text-ink tabular">{money(v)}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 py-3">
                  <dt className="font-bold text-ink">{complete ? "Profit" : "Profit so far"}</dt>
                  <dd className="font-bold text-ink tabular">{money(p.profit)}</dd>
                </div>
              </dl>
            </Card>
            <Card>
              <CardHeader title="Other expenses" sub="Costs Amazon doesn't charge. Monthly ones are spread over the days of the month." />
              {d.entered.expenses.length ? (
                <ul className="max-h-[300px] divide-y divide-line overflow-auto">
                  {d.entered.expenses.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-ink">{e.name}</div>
                        <div className="text-xs text-muted">
                          {EXPENSE_CATEGORIES.find((c) => c.value === e.category)?.label} · {e.sku ?? "whole brand"} · {e.frequency === "once" ? shortDate(e.startsOn) : `from ${shortDate(e.startsOn)}${e.endsOn ? ` to ${shortDate(e.endsOn)}` : ""}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-semibold text-ink tabular">
                          {money(e.amount)}
                          {e.frequency === "monthly" && " / month"}
                        </div>
                        <div className="text-xs text-muted tabular">{money(expenseInRange(e, range.from, range.to))} in these dates</div>
                      </div>
                      <DeleteExpense brand={slug} id={e.id} name={e.name} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-6 py-5 text-sm text-muted">None yet. Add your 3PL, software and other costs below.</p>
              )}
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader title="Profit by product" sub="Shared costs are charges, ads and expenses that belong to no single product, split by sales." />
            <DataTable
              searchKeys={["sku", "name", "asin"]}
              exportName={`${slug}-profit-${range.from}-${range.to}`}
              defaultSort={{ key: "sales", dir: "desc" }}
              totals={{ sum: ["units", "sales", "refunds", "fees", "ads", "shared", "expenses", "productCost", "profit"], ratio: { margin: ["profit", "sales"] }, strict: ["productCost", "profit"] }}
              columns={[
                { key: "sku", label: "SKU", nowrap: true },
                { key: "name", label: "Product" },
                { key: "units", label: "Units", format: "int" },
                { key: "sales", label: "Sales", format: "money" },
                { key: "profit", label: "Profit", format: "money" },
                { key: "margin", label: "Margin", format: "pct" },
                { key: "goal", label: "Goal" },
                { key: "status", label: "Status", badge: { "Meets goal": "good", "Below goal": "bad", "Cost missing": "warn", "No goal": "neutral" } },
                { key: "perUnit", label: "Profit / unit", format: "money" },
                { key: "productCost", label: "Product cost", format: "money" },
                { key: "fees", label: "Amazon fees", format: "money" },
                { key: "ads", label: "Ads", format: "money" },
                { key: "refunds", label: "Refunds", format: "money" },
                { key: "expenses", label: "Own expenses", format: "money" },
                { key: "shared", label: "Shared costs", format: "money" },
                { key: "asin", label: "ASIN" },
              ]}
              rows={p.skus.map((s) => ({
                sku: s.sku,
                name: name(s.sku) || null,
                asin: d.products.get(s.sku)?.asin || null,
                units: s.units,
                sales: s.sales,
                profit: s.profit,
                margin: s.margin,
                goal: s.goal ? goalText(s.goal) + (s.goal.kind === "month" ? " / month" : "") : null,
                status: s.productCost == null ? "Cost missing" : s.goalMet == null ? "No goal" : s.goalMet ? "Meets goal" : "Below goal",
                perUnit: s.profit != null && s.units ? s.profit / s.units : null,
                productCost: s.productCost,
                fees: s.fees - s.reimbursed,
                ads: s.ads,
                refunds: -s.refunds,
                expenses: s.expenses,
                shared: s.shared,
              }))}
            />
          </Card>
        </>
      )}

      <div id="costs" className="mt-4 grid scroll-mt-6 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title="Product costs and goals" sub="Cost per unit landed at Amazon: product, freight, duty. Goal: a margin (25%) or profit per month (500)." />
          {costRows.length ? <CostsForm brand={slug} rows={costRows} /> : <p className="px-6 py-5 text-sm text-muted">Products appear here once Amazon&apos;s charges load. You can paste their costs now.</p>}
          <PasteCostsForm brand={slug} />
        </Card>
        <Card>
          <CardHeader title="Add an expense" />
          <ExpenseForm brand={slug} today={range.through} skus={costRows.map((r) => r.sku)} />
        </Card>
      </div>
      <p className="mt-3 text-xs text-faint">
        Sales, refunds and fees count on the day Amazon posts them, so sales here differ from sales by order date. Returned units keep their product cost, because Amazon doesn&apos;t say here whether they can be resold. Amazon fees
        in the table are after reimbursements. Not included: sales tax and income tax.
      </p>
    </>
  );
}

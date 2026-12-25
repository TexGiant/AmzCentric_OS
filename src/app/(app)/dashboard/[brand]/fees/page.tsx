import Link from "next/link";
import { Receipt } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { RangePicker } from "@/components/date-range";
import { Alert, Card, CardHeader, Delta, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { HISTORY_DAYS, KIND_INFO, summarizeCharges, type FeeKind, type SkuFees } from "@/lib/charges/rules";
import { chargesData } from "@/lib/charges/store";
import { daysBetween } from "@/lib/dates";
import { money, pct } from "@/lib/format";
import { change } from "@/lib/metrics";
import { brandRange, customParams, getBrandOr404, param, rangeLabel, type BrandParams, type SearchParams } from "@/lib/page";
import { can, canSeeBrand } from "@/lib/rbac";

export const metadata = { title: "Amazon fees" };

/** Charged this much more per unit than Amazon's estimate (and at least 25 cents) is worth a look. */
const OVER_ESTIMATE = 0.1;
const MIN_UNITS = 5;

export default async function FeesPage({ params, searchParams }: { params: BrandParams; searchParams: SearchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const brand = await getBrandOr404(slug, "fees");
  const range = await brandRange(slug, param(sp, "range"), 30, customParams(sp));
  const d = await chargesData(slug, range);
  const isAdmin = can(brand.access, "settings");
  const days = daysBetween(range.from, range.to) + 1;

  const header = (
    <PageHeader
      eyebrow="Products & market"
      title="Amazon fees"
      subtitle={`${brand.name} · what Amazon charged and for what · ${rangeLabel(range)}`}
      right={<RangePicker basePath={`/dashboard/${slug}/fees`} range={range} maxDate={range.through} />}
    />
  );
  const note = (title: string, body: React.ReactNode) => (
    <>
      {header}
      <Card>
        <Empty icon={<Receipt className="size-8" strokeWidth={1.5} />} title={title}>
          {body}
        </Empty>
      </Card>
    </>
  );

  if (!d.ready)
    return (
      <>
        {header}
        <Alert tone="warn" title="One setup step left">
          Run <code>supabase/migrations/0017_amazon_charges.sql</code> in the Supabase SQL editor (after 0012). Charges start loading within 30 minutes.
        </Alert>
      </>
    );
  if (!d.linked)
    return note(
      "Not connected to Seller Central yet",
      isAdmin ? (
        <Link href="/settings/seller-central" className="font-semibold text-brand-ink underline">
          Connect it in Settings → Seller Central
        </Link>
      ) : (
        "Ask an admin to connect it in Settings → Seller Central."
      ),
    );
  if (!d.supported) return note("This marketplace isn't supported yet", "Ask for it to be added, so its charges are read in the right currency.");

  const problem = d.problem && (
    <Alert tone="warn" title={d.problem.denied ? "Amazon refused access to this account's charges" : "The last update didn't finish"}>
      {d.problem.denied
        ? "Either the account's approval was withdrawn, or the app needs Amazon's Finance and Accounting role (always the case in Europe). After Amazon grants a role, the seller account has to be connected again. The app asks again every 6 hours."
        : `${d.problem.error}. The app tries again every 30 minutes.`}
    </Alert>
  );
  if (d.daysRead === 0)
    return (
      <>
        {header}
        {problem}
        {!d.problem && (
          <Card>
            <Empty icon={<Receipt className="size-8" strokeWidth={1.5} />} title="No charges loaded for these dates yet">
              Amazon&apos;s charges load every 30 minutes, newest day first, back to {HISTORY_DAYS} days before the account was connected.
            </Empty>
          </Card>
        )}
      </>
    );

  const now = summarizeCharges(d.now);
  const before = d.prevDaysRead >= days ? summarizeCharges(d.prev) : null;
  const prevKind = new Map(before?.groups.map((g) => [g.kind, g.charged]));
  const ofSales = (v: number) => (now.sales > 0 ? v / now.sales : null);
  const biggest = Math.max(...now.groups.map((g) => g.charged), 0);
  const estimate = new Map(d.preview.map((p) => [p.sku, p]));
  const shared = d.sharedWith.filter((b) => canSeeBrand(brand.access, b)).length;

  const estimatedPerUnit = (sku: string) => {
    const p = estimate.get(sku);
    return p?.referral != null && p.fulfillment != null ? p.referral + p.fulfillment : null;
  };
  const isOver = (s: SkuFees) => {
    const est = estimatedPerUnit(s.sku);
    return est != null && s.perUnit != null && s.units >= MIN_UNITS && s.perUnit - est >= Math.max(0.25, est * OVER_ESTIMATE);
  };
  const skus = now.skus.filter((s) => s.sku);
  const over = skus.filter(isOver);
  const noSku = now.skus.find((s) => !s.sku);
  const kindOf = (s: SkuFees, k: FeeKind) => s.byKind[k] ?? 0;

  return (
    <>
      {header}
      {problem}
      <div className="mb-4 flex flex-wrap gap-2">
        <Pill dot tone={d.daysRead >= days ? "good" : "warn"}>{d.daysRead >= days ? "Every day loaded" : `${d.daysRead} of ${days} days loaded`}</Pill>
        <Pill>Amounts in {d.currency}</Pill>
        <Pill>By the date Amazon posted the charge</Pill>
      </div>
      {d.sharedWith.length > 0 && (
        <Alert tone="info" title="These charges cover the whole seller account">
          {d.sharedWith.length} other brand{d.sharedWith.length > 1 ? "s use" : " uses"} the same seller account{shared === 0 ? "" : `, including ${d.sharedWith.filter((b) => canSeeBrand(brand.access, b)).join(", ")}`}. Amazon doesn&apos;t split its charges by brand, so each of them shows
          the same totals. Don&apos;t add them up.
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Amazon fees" value={money(now.charged)} sub="without advertising" delta={before ? change(now.charged, before.charged) : undefined} invert />
        <Kpi label="Fees as % of sales" value={pct(ofSales(now.charged))} sub={`${money(now.sales)} sales · ${now.units.toLocaleString("en-US")} units`} />
        <Kpi label="Ads paid from balance" value={money(now.ads)} sub="Ads paid by card aren't in here" delta={before ? change(now.ads, before.ads) : undefined} invert />
        <Kpi label="Reimbursed by Amazon" value={money(now.reimbursed)} sub="lost, damaged, liquidated" />
      </div>

      <Card className="mt-4">
        <CardHeader title="What Amazon charged for" sub="Biggest first. Change is against the same number of days before." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-line bg-canvas text-[11px] font-bold tracking-[0.1em] text-muted uppercase">
                <th className="py-3 pr-3 pl-6 text-left">Charge</th>
                <th className="w-[26%] px-3 text-left">Share of fees</th>
                <th className="px-3 text-right">Amount</th>
                <th className="px-3 text-right">% of sales</th>
                <th className="pr-6 text-right">Change</th>
              </tr>
            </thead>
            {now.groups.map((g) => (
              <tbody key={g.kind} className="border-b border-line last:border-b-0">
                <tr>
                  <td className="pt-3.5 pr-3 pb-1.5 pl-6">
                    <div className="font-bold text-ink">{KIND_INFO[g.kind].label}</div>
                    <div className="text-xs text-muted">{KIND_INFO[g.kind].about}</div>
                  </td>
                  <td className="px-3">
                    <div className="h-2 rounded-pill bg-brand" style={{ width: `${biggest > 0 ? Math.max(1, (Math.max(0, g.charged) / biggest) * 100) : 0}%` }} aria-hidden />
                    <div className="mt-1 text-xs text-muted tabular">{pct(now.charged > 0 ? g.charged / now.charged : null)}</div>
                  </td>
                  <td className="px-3 text-right font-bold text-ink tabular">{money(g.charged)}</td>
                  <td className="px-3 text-right tabular">{pct(ofSales(g.charged))}</td>
                  <td className="pr-6 text-right">{before ? <Delta value={change(g.charged, prevKind.get(g.kind) ?? 0)} invert /> : <span className="text-xs text-faint">—</span>}</td>
                </tr>
                {g.lines.map((l, i) => (
                  <tr key={l.label} className="text-xs text-ink-2">
                    <td className={`pr-3 pl-10 ${i === g.lines.length - 1 ? "pt-1 pb-3.5" : "py-1"}`}>{l.label}</td>
                    <td />
                    <td className="px-3 text-right tabular">{money(l.charged)}</td>
                    <td className="px-3 text-right text-muted tabular">{pct(ofSales(l.charged))}</td>
                    <td />
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        {now.groups.length === 0 && <p className="px-6 py-6 text-sm text-muted">Amazon posted no charges in these dates.</p>}
        <p className="border-t border-line px-6 py-3 text-xs text-muted">A negative amount is money back from Amazon, such as the referral fee it returns when an order is refunded.</p>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="What's left after Amazon" sub="Not profit yet: product cost and outside expenses aren't in the app." />
          <dl className="divide-y divide-line px-6 text-sm">
            {(
              [
                ["Sales, after discounts", now.sales],
                ["Refunded to buyers", now.refunds],
                ["Amazon fees", -now.charged],
                ["Ads paid from balance", -now.ads],
                ["Reimbursed by Amazon", now.reimbursed],
              ] as Array<[string, number]>
            ).map(([label, v]) => (
              <div key={label} className="flex justify-between gap-4 py-2.5">
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-semibold text-ink tabular">{money(v)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 py-3">
              <dt className="font-bold text-ink">Left before product cost</dt>
              <dd className="font-bold text-ink tabular">{money(now.left)}</dd>
            </div>
          </dl>
        </Card>
        <Card>
          <CardHeader title="Reimbursed by Amazon" sub="Money Amazon paid back, by reason" />
          {now.reimbursements.length ? (
            <dl className="divide-y divide-line px-6 text-sm">
              {now.reimbursements.map((r) => (
                <div key={r.type} className="flex justify-between gap-4 py-2.5">
                  <dt className="text-ink-2">{r.label}</dt>
                  <dd className="font-semibold text-ink tabular">{money(-r.charged)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="px-6 py-6 text-sm text-muted">None in these dates.</p>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Fees by SKU"
          sub={
            d.preview.length
              ? "Charged per unit is referral + fulfillment on shipped units. The estimate is Amazon's own, at today's price and size."
              : "Amazon's estimate per unit fills in once the first fee report arrives."
          }
          right={over.length ? <Pill tone="warn">{over.length} charged above estimate</Pill> : undefined}
        />
        <DataTable
          searchKeys={["sku", "asin", "name"]}
          exportName={`${slug}-amazon-fees-${range.from}-${range.to}`}
          defaultSort={{ key: "charged", dir: "desc" }}
          totals={{ sum: ["units", "sales", "charged", "referral", "fulfillment", "otherFees"], ratio: { share: ["charged", "sales"] } }}
          columns={[
            { key: "sku", label: "SKU", nowrap: true },
            { key: "name", label: "Product" },
            { key: "units", label: "Units", format: "int" },
            { key: "sales", label: "Sales", format: "money" },
            { key: "charged", label: "Fees", format: "money" },
            { key: "share", label: "% of sales", format: "pct" },
            { key: "perUnit", label: "Charged / unit", format: "money" },
            { key: "estimate", label: "Estimate / unit", format: "money" },
            { key: "check", label: "Check", badge: { "Above estimate": "warn" } },
            { key: "referral", label: "Referral", format: "money" },
            { key: "fulfillment", label: "Fulfillment", format: "money" },
            { key: "otherFees", label: "Other fees", format: "money" },
            { key: "asin", label: "ASIN" },
          ]}
          rows={skus.map((s) => {
            const p = estimate.get(s.sku);
            return {
              sku: s.sku,
              name: p?.name || null,
              asin: p?.asin || null,
              units: s.units,
              sales: s.sales,
              charged: s.charged,
              share: s.sales > 0 ? s.charged / s.sales : null,
              referral: kindOf(s, "referral"),
              fulfillment: kindOf(s, "fulfillment"),
              otherFees: s.charged - kindOf(s, "referral") - kindOf(s, "fulfillment"),
              perUnit: s.perUnit,
              estimate: estimatedPerUnit(s.sku),
              check: isOver(s) ? "Above estimate" : null,
            };
          })}
        />
        {noSku && noSku.charged !== 0 && (
          <p className="border-t border-line px-6 py-3 text-xs text-muted">
            {money(noSku.charged)} more isn&apos;t tied to a SKU by Amazon (usually storage, inbound shipping and the subscription), so it isn&apos;t in this table.
          </p>
        )}
      </Card>
      <p className="mt-3 text-xs text-faint">
        Recent days can still grow: Amazon posts orders up to 48 hours late, and later when it holds the payment. Not shown: sales tax, payouts, reserves and loans.
      </p>
    </>
  );
}

import { money, pct } from "@/lib/format";
import { SALES_VIEWS, organicSales, organicShare, type SalesView } from "@/lib/sales/view";
import type { SalesStatus } from "@/lib/sales/rules";

/** The two figures that aren't the headline, e.g. "Ad $1,200.00 · Organic $3,400.00 (74%)". */
export function SalesSplit({ t, headline }: { t: { sales: number; totalSales?: number | null }; headline: SalesView }) {
  if (t.totalSales == null) return null;
  const parts: Record<SalesView, string> = {
    total: `Total ${money(t.totalSales)}`,
    ad: `Ad ${money(t.sales)}`,
    organic: `Organic ${money(organicSales(t))} (${pct(organicShare(t), 0)})`,
  };
  return (
    <>
      {SALES_VIEWS.filter((v) => v.key !== headline).map((v) => (
        <span key={v.key} className="block">
          {parts[v.key]}
        </span>
      ))}
    </>
  );
}

/** How the three figures relate, or why only ad sales show. */
export function SalesNote({ status, className = "mt-2" }: { status: SalesStatus; className?: string }) {
  return (
    <p className={`${className} text-xs text-faint`}>
      {status.note && <span className="font-semibold text-warn-ink">{status.note} </span>}
      {status.ready &&
        "Total = everything ordered on Amazon, before refunds. Organic = total − ad sales, so it is an estimate: Amazon credits an ad with sales up to 7 days after the click (14 for Sponsored Brands and Display). ACOS always uses ad sales, TACOS total sales."}
    </p>
  );
}

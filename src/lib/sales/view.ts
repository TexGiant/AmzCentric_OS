import type { Totals } from "@/lib/metrics";

/*
 * The Total / Ad / Organic sales switch. Pure, so pages, the switch and tests share it.
 * Only sales figures follow the switch. ACOS is always spend ÷ ad sales, TACOS always spend ÷ total sales.
 */

export type SalesView = "total" | "ad" | "organic";

export const SALES_VIEWS: Array<{ key: SalesView; label: string }> = [
  { key: "total", label: "Total sales" },
  { key: "ad", label: "Ad sales" },
  { key: "organic", label: "Organic sales" },
];
/** Remembered per browser, so the choice holds on every page and brand. */
export const SALES_VIEW_COOKIE = "amz_sales_view";

export const parseSalesView = (raw: string | undefined): SalesView => SALES_VIEWS.find((v) => v.key === raw)?.key ?? "total";
export const salesLabel = (view: SalesView) => SALES_VIEWS.find((v) => v.key === view)!.label;

type Sales = Pick<Totals, "sales" | "totalSales">;

/**
 * Total minus ad-attributed sales, worked out on the period's sums. Amazon can credit an ad with a
 * sale days after the click, so on a short period ad sales can exceed total sales; that shows as 0.
 */
export const organicSales = (t: Sales): number | null => (t.totalSales == null ? null : Math.max(0, t.totalSales - t.sales));

export const salesOf = (t: Sales, view: SalesView): number | null => (view === "ad" ? t.sales : view === "total" ? (t.totalSales ?? null) : organicSales(t));

/** What a figure can actually show: ad sales when there is no total for it. */
export const viewFor = (t: Sales, view: SalesView): SalesView => (t.totalSales == null ? "ad" : view);

export const organicShare = (t: Sales): number | null => (t.totalSales ? organicSales(t)! / t.totalSales : null);

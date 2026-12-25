import type { ProductRow, ProductSales } from "@/lib/data/types";
import { ZERO } from "@/lib/metrics";

/** Ad figures with each product's total sales; products that sold without ads get a row of their own. */
export function withProductSales(ads: ProductRow[], sold: ProductSales[]): ProductRow[] {
  const by = new Map(sold.map((s) => [s.asin, s]));
  const known = new Set(ads.map((a) => a.asin));
  return [
    ...ads.map((a) => ({ ...a, totalSales: by.get(a.asin)?.totalSales ?? null, totalOrders: by.get(a.asin)?.totalOrders ?? null })),
    ...sold
      .filter((s) => !known.has(s.asin) && s.totalOrders > 0)
      .map((s) => ({ asin: s.asin, sku: null, ...ZERO, totalSales: s.totalSales, totalOrders: s.totalOrders })),
  ];
}

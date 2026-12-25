import "server-only";
import { forMarketplace, type ChargeRow } from "@/lib/charges/rules";
import { chargesData } from "@/lib/charges/store";
import { data } from "@/lib/data";
import { addDays, eachDay, type Range } from "@/lib/dates";
import { isDemoMode } from "@/lib/env";
import { ALWAYS, computeProfit, type DayUnits, type Expense, type Profit, type SkuCost, type SkuGoal } from "@/lib/profit/rules";
import { createAdminClient } from "@/lib/supabase/admin";

/** Profit for one brand and range (service role: callers check the "fees" permission and the brand first). */

export type Entered = { ready: boolean; costs: SkuCost[]; goals: SkuGoal[]; expenses: Expense[] };
export type ProfitData = {
  charges: "ready" | "needs_migration" | "not_linked" | "unsupported";
  /** Migration 0019 ran. */
  ready: boolean;
  profit: Profit;
  entered: Entered;
  daysRead: number;
  problem: { denied: boolean; error: string } | null;
  /** Several brands sell through this seller account. */
  sharedAccount: boolean;
  /** On a shared account: SKUs that couldn't be matched to any of its brands. */
  unmatched: string[];
  products: Map<string, { name: string; asin: string }>;
  currency: string;
};

const MISSING = new Set(["42P01", "PGRST205", "PGRST202"]);
type R = Record<string, unknown>;

/** Every row, past the API's 1,000-row limit. */
async function allRows(table: "sku_costs" | "sku_goals" | "brand_expenses", brands: string[]): Promise<R[] | null> {
  const out: R[] = [];
  for (let at = 0; ; at += 1000) {
    const q = createAdminClient().from(table).select("*").in("brand_slug", brands);
    const { data: rows, error } = await (table === "brand_expenses" ? q.order("starts_on", { ascending: false }).order("id") : table === "sku_costs" ? q.order("sku").order("valid_from").order("brand_slug") : q.order("sku").order("brand_slug")).range(at, at + 999);
    if (error && MISSING.has(error.code)) return null;
    if (error) throw new Error(error.message);
    out.push(...((rows ?? []) as R[]));
    if ((rows ?? []).length < 1000) return out;
  }
}

export async function enteredCosts(brand: string): Promise<Entered> {
  if (isDemoMode()) return { ready: true, ...(await demoEntered(brand)) };
  const [costs, goals, expenses] = await Promise.all([allRows("sku_costs", [brand]), allRows("sku_goals", [brand]), allRows("brand_expenses", [brand])]);
  if (!costs || !goals || !expenses) return { ready: false, costs: [], goals: [], expenses: [] };
  return {
    ready: true,
    costs: costs.map((r) => ({ sku: String(r.sku), validFrom: String(r.valid_from), unitCost: Number(r.unit_cost) })),
    goals: goals.map((r) => ({ sku: String(r.sku), kind: r.kind as SkuGoal["kind"], value: Number(r.value) })),
    expenses: expenses.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      category: r.category as Expense["category"],
      amount: Number(r.amount),
      frequency: r.frequency as Expense["frequency"],
      startsOn: String(r.starts_on),
      endsOn: (r.ends_on as string | null) ?? null,
      sku: (r.sku as string | null) ?? null,
    })),
  };
}

const plainSku = (s: string | null) => (s ? s.split(" · ")[0] : null);

async function unitsPerDay(brand: string, rows: ChargeRow[], range: Pick<Range, "from" | "to">): Promise<DayUnits[]> {
  if (isDemoMode()) {
    // The sample charges are totals: spread them evenly over the days.
    const days = eachDay(range.from, range.to);
    return rows.filter((r) => r.units).flatMap((r) => days.map((day) => ({ day, sku: r.sku, units: r.units / days.length })));
  }
  const db = createAdminClient();
  const link = await db.from("brand_sp_links").select("sp_account_id, marketplace_id").eq("brand_slug", brand).single();
  if (link.error) throw new Error(link.error.message);
  const res = await db.rpc("sp_sku_units", { p_account: link.data.sp_account_id, p_from: range.from, p_to: range.to });
  if (res.error) throw new Error(res.error.message);
  const all = (res.data as R[]).map((r) => ({ kind: "sales" as const, type: "", onRefund: false, amount: 0, day: String(r.day), sku: String(r.sku), currency: String(r.currency), marketplace: String(r.marketplace), units: Number(r.units) }));
  return forMarketplace(all, link.data.marketplace_id as string) as Array<ChargeRow & { day: string }>;
}

/**
 * Which SKUs belong to this brand when several brands share a seller account. Amazon doesn't say, so a
 * SKU counts as a brand's when that brand advertised it in the last 90 days or has a cost entered for it.
 */
async function skuOwners(brand: string, others: string[], skus: string[], asinOf: Map<string, string>, through: string): Promise<{ own: Set<string>; unmatched: string[] }> {
  const db = createAdminClient();
  const claims = async (slugs: string[]) => {
    const ids = new Set<string>();
    for (const slug of slugs) {
      const { data: rows, error } = await db.rpc("product_summary", { p_brand: slug, p_from: addDays(through, -89), p_to: through });
      if (error) throw new Error(error.message);
      for (const r of (rows ?? []) as R[]) for (const id of [r.asin, r.sku]) if (id) ids.add(String(id));
    }
    for (const r of (await allRows("sku_costs", slugs)) ?? []) ids.add(String(r.sku));
    return ids;
  };
  const [mine, theirs] = await Promise.all([claims([brand]), claims(others)]);
  const has = (ids: Set<string>, sku: string) => ids.has(sku) || ids.has(asinOf.get(sku) ?? "");
  return { own: new Set(skus.filter((s) => has(mine, s))), unmatched: skus.filter((s) => !has(mine, s) && !has(theirs, s)) };
}

export async function profitData(brand: string, range: Range): Promise<ProfitData> {
  const [charges, entered] = await Promise.all([chargesData(brand, range), enteredCosts(brand)]);
  const products = new Map(charges.preview.map((p) => [p.sku, { name: p.name, asin: p.asin }]));
  const asinOf = new Map(charges.preview.filter((p) => p.asin).map((p) => [p.sku, p.asin]));
  const state = !charges.ready ? "needs_migration" : !charges.linked ? "not_linked" : !charges.supported ? "unsupported" : "ready";
  const usable = state === "ready" && entered.ready;

  const [ads, total, units] = await Promise.all([
    data().products(brand, range.from, range.to),
    data().window(brand, null, range.from, range.to),
    usable ? unitsPerDay(brand, charges.now, range) : Promise.resolve([]),
  ]);
  const sharedAccount = charges.sharedWith.length > 0;
  const skus = [...new Set([...charges.now.map((r) => r.sku), ...asinOf.keys()])].filter(Boolean);
  const owners = usable && sharedAccount ? await skuOwners(brand, charges.sharedWith, skus, asinOf, range.to) : null;

  const profit = computeProfit({
    from: range.from,
    to: range.to,
    rows: charges.now,
    units,
    adsByAsin: ads.map((a) => ({ asin: a.asin, sku: plainSku(a.sku), cost: a.cost })),
    adTotal: total.cost,
    asinOf,
    costs: entered.costs,
    goals: entered.goals,
    expenses: entered.expenses,
    ownSkus: owners?.own ?? null,
  });
  return { charges: state, ready: entered.ready, profit, entered, daysRead: charges.daysRead, problem: charges.problem, sharedAccount, unmatched: owners?.unmatched ?? [], products, currency: charges.currency };
}

// ── Demo ────────────────────────────────────────────────────────────────

type DemoEntered = Omit<Entered, "ready">;
const g = globalThis as unknown as { __amzProfit?: Map<string, DemoEntered> };

/** Sample costs, kept in memory so the forms can be tried. The last product has no cost yet. */
export async function demoEntered(brand: string): Promise<DemoEntered> {
  const all = (g.__amzProfit ??= new Map());
  const cur = all.get(brand);
  if (cur) return cur;
  const today = new Date().toISOString().slice(0, 10);
  const products = (await data().products(brand, addDays(today, -30), addDays(today, -1))).sort((a, b) => a.asin.localeCompare(b.asin));
  const skus = products.map((p) => ({ sku: plainSku(p.sku) ?? p.asin, price: p.units ? p.sales / p.units : 25 }));
  const made: DemoEntered = {
    costs: skus.slice(0, -1).map((s) => ({ sku: s.sku, validFrom: ALWAYS, unitCost: Math.round(s.price * 24) / 100 })),
    goals: skus.map((s, i) => ({ sku: s.sku, kind: "margin", value: i % 2 ? 0.25 : 0.12 })),
    expenses: [
      { id: "demo-3pl", name: "3PL storage and prep", category: "3pl", amount: 850, frequency: "monthly", startsOn: addDays(today, -200), endsOn: null, sku: null },
      { id: "demo-photo", name: "Product photos", category: "services", amount: 420, frequency: "once", startsOn: addDays(today, -12), endsOn: null, sku: skus[0]?.sku ?? null },
    ],
  };
  all.set(brand, made);
  return made;
}

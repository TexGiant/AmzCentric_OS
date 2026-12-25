import { summarizeCharges, type ChargeRow } from "@/lib/charges/rules";
import { daysInMonth, eachDay } from "@/lib/dates";

/*
 * Profit per SKU = sales posted by Amazon − refunds − Amazon fees + reimbursements − ads − product cost − other expenses.
 * Pure, so it can be tested. Costs that belong to no single SKU are shared out by each SKU's part of sales,
 * so the SKUs add up to the brand. A SKU without a product cost has no profit figure (null), never a wrong one.
 */

export type SkuCost = { sku: string; validFrom: string; unitCost: number };
export type SkuGoal = { sku: string; kind: "margin" | "month"; value: number };
export const EXPENSE_CATEGORIES = [
  { value: "3pl", label: "3PL / warehouse" },
  { value: "freight", label: "Freight & customs" },
  { value: "software", label: "Software" },
  { value: "services", label: "Services" },
  { value: "other", label: "Other" },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];
export type Expense = { id: string; name: string; category: ExpenseCategory; amount: number; frequency: "once" | "monthly"; startsOn: string; endsOn: string | null; sku: string | null };
export type DayUnits = { day: string; sku: string; units: number };

/** A first cost applies to all past sales. */
export const ALWAYS = "2000-01-01";

/** Part of an expense that falls in the range. Monthly amounts are spread evenly over each month's days. */
export function expenseInRange(e: Pick<Expense, "amount" | "frequency" | "startsOn" | "endsOn">, from: string, to: string): number {
  if (e.frequency === "once") return e.startsOn >= from && e.startsOn <= to ? e.amount : 0;
  const start = e.startsOn > from ? e.startsOn : from;
  const end = e.endsOn && e.endsOn < to ? e.endsOn : to;
  return eachDay(start, end).reduce((s, d) => s + e.amount / daysInMonth(d), 0);
}

/** Cost of the units shipped, each at the cost valid that day. Null when any unit has no cost. */
export function productCost(units: DayUnits[], costs: SkuCost[]): number | null {
  const newestFirst = [...costs].sort((a, b) => b.validFrom.localeCompare(a.validFrom));
  let total = 0;
  for (const u of units) {
    if (!u.units) continue;
    const c = newestFirst.find((x) => x.validFrom <= u.day);
    if (!c) return null;
    total += u.units * c.unitCost;
  }
  return total;
}

export type ProfitInput = {
  from: string;
  to: string;
  rows: ChargeRow[];
  units: DayUnits[];
  /** Sponsored Products spend per ASIN, and the brand's whole ad spend (all ad types). */
  adsByAsin: Array<{ asin: string; sku: string | null; cost: number }>;
  adTotal: number;
  asinOf: Map<string, string>;
  costs: SkuCost[];
  goals: SkuGoal[];
  expenses: Expense[];
  /** On a seller account shared by several brands: this brand's SKUs. Null = every SKU is this brand's. */
  ownSkus: Set<string> | null;
};

export type SkuProfit = {
  sku: string;
  units: number;
  sales: number;
  refunds: number;
  fees: number;
  reimbursed: number;
  ads: number;
  expenses: number;
  shared: number;
  productCost: number | null;
  /** Everything except product cost. */
  beforeCost: number;
  profit: number | null;
  margin: number | null;
  goal: SkuGoal | null;
  /** met / missed, or null without a goal or a profit figure. */
  goalMet: boolean | null;
};
export type Profit = {
  skus: SkuProfit[];
  sales: number;
  refunds: number;
  fees: number;
  reimbursed: number;
  ads: number;
  expenses: number;
  /** Product cost of the SKUs that have one. */
  productCost: number;
  /** After every cost that is known; only final when `missingCost` is empty. */
  profit: number;
  missingCost: string[];
};

export function computeProfit(i: ProfitInput): Profit {
  const all = summarizeCharges(i.rows);
  const mine = (sku: string) => !!sku && (!i.ownSkus || i.ownSkus.has(sku));
  const own = all.skus.filter((s) => mine(s.sku));
  const loose = all.skus.find((s) => !s.sku);
  const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
  const ownSales = sum(own, (s) => s.sales);
  const accountSales = sum(all.skus.filter((s) => s.sku), (s) => s.sales);
  // Account-wide charges (storage, subscription…): this brand carries its part of the account's sales.
  const part = !i.ownSkus ? 1 : accountSales > 0 ? ownSales / accountSales : 0;

  // Ads: each ASIN's spend goes to its SKUs by units shipped (evenly when none shipped).
  const adsOf = new Map<string, number>();
  const known = new Set([...own.map((s) => s.sku), ...[...i.asinOf.keys()].filter(mine)]);
  const unitsOf = new Map(own.map((s) => [s.sku, s.units]));
  for (const a of i.adsByAsin) {
    if (!a.cost) continue;
    let skus = [...known].filter((s) => i.asinOf.get(s) === a.asin);
    if (!skus.length && a.sku && known.has(a.sku)) skus = [a.sku];
    const total = sum(skus, (s) => unitsOf.get(s) ?? 0);
    for (const s of skus) adsOf.set(s, (adsOf.get(s) ?? 0) + a.cost * (total ? (unitsOf.get(s) ?? 0) / total : 1 / skus.length));
  }
  // Without an Ads connection, the only ad cost known is what Amazon took from the balance.
  const ads = i.adTotal > 0 ? i.adTotal : all.ads * part;
  const looseAds = Math.max(0, ads - sum([...adsOf.values()], (x) => x));

  const expenseOf = new Map<string, number>();
  let looseExpenses = 0;
  for (const e of i.expenses) {
    const amount = expenseInRange(e, i.from, i.to);
    if (!amount) continue;
    if (e.sku) {
      expenseOf.set(e.sku, (expenseOf.get(e.sku) ?? 0) + amount);
    } else looseExpenses += amount;
  }

  const looseFees = (loose?.charged ?? 0) * part;
  const looseCredits = (loose?.reimbursed ?? 0) * part;
  const looseSales = (loose?.sales ?? 0) * part;
  const looseRefunds = (loose?.refunds ?? 0) * part;
  const pool = looseFees + looseAds + looseExpenses - looseCredits - looseSales - looseRefunds;

  const bySku = new Map(own.map((s) => [s.sku, s]));
  const names = new Set([...bySku.keys(), ...adsOf.keys(), ...expenseOf.keys()]);
  const unitDays = new Map<string, DayUnits[]>();
  for (const u of i.units) unitDays.set(u.sku, [...(unitDays.get(u.sku) ?? []), u]);
  const days = eachDay(i.from, i.to);
  const months = sum(days, (d) => 1 / daysInMonth(d));

  const skus = [...names].map((sku): SkuProfit => {
    const s = bySku.get(sku);
    const sales = s?.sales ?? 0;
    const refunds = s?.refunds ?? 0;
    const fees = s?.charged ?? 0;
    const reimbursed = s?.reimbursed ?? 0;
    const skuAds = adsOf.get(sku) ?? 0;
    const expenses = expenseOf.get(sku) ?? 0;
    const shared = ownSales > 0 ? pool * (sales / ownSales) : 0;
    const cost = productCost(unitDays.get(sku) ?? [], i.costs.filter((c) => c.sku === sku));
    const beforeCost = sales + refunds - fees + reimbursed - skuAds - expenses - shared;
    const profit = cost == null ? null : beforeCost - cost;
    const margin = profit != null && sales > 0 ? profit / sales : null;
    const goal = i.goals.find((g) => g.sku === sku) ?? null;
    const actual = goal?.kind === "margin" ? margin : profit;
    const target = goal ? (goal.kind === "margin" ? goal.value : goal.value * months) : null;
    return { sku, units: s?.units ?? 0, sales, refunds, fees, reimbursed, ads: skuAds, expenses, shared, productCost: cost, beforeCost, profit, margin, goal, goalMet: actual == null || target == null ? null : actual >= target };
  });
  skus.sort((a, b) => b.sales - a.sales);

  const out = {
    sales: ownSales + looseSales,
    refunds: sum(own, (s) => s.refunds) + looseRefunds,
    fees: sum(own, (s) => s.charged) + looseFees,
    reimbursed: sum(own, (s) => s.reimbursed) + looseCredits,
    ads: Math.max(ads, sum([...adsOf.values()], (x) => x)),
    expenses: looseExpenses + sum([...expenseOf.values()], (x) => x),
    productCost: sum(skus, (s) => s.productCost ?? 0),
  };
  return {
    ...out,
    skus,
    profit: out.sales + out.refunds - out.fees + out.reimbursed - out.ads - out.expenses - out.productCost,
    missingCost: skus.filter((s) => s.productCost == null).map((s) => s.sku),
  };
}

// ── What people type ────────────────────────────────────────────────────

/** "4.20", "$4.20", "1,204.5" → number; null when it isn't a plain positive amount. */
export function parseAmount(raw: string): number | null {
  const t = raw.replace(/[$,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(t) || /^\.\d+$/.test(t) ? Number(t) : null;
}

/** "25%" = margin; "500" or "$500" = profit per month. */
export function parseGoal(raw: string): Pick<SkuGoal, "kind" | "value"> | null {
  const percent = raw.trim().endsWith("%");
  const v = parseAmount(raw.replace(/%\s*$/, ""));
  if (v == null || (percent && v > 100)) return null;
  return percent ? { kind: "margin", value: v / 100 } : { kind: "month", value: v };
}
export const goalText = (g: Pick<SkuGoal, "kind" | "value"> | null) => (!g ? "" : g.kind === "margin" ? `${Number((g.value * 100).toFixed(2))}%` : `$${g.value}`);

export type PastedCost = { sku: string; cost: number; goal: Pick<SkuGoal, "kind" | "value"> | null };
/** Rows copied from a spreadsheet: SKU, cost, optional goal (tabs, or commas in a CSV). A heading row is skipped. */
export function parsePastedCosts(text: string): { rows: PastedCost[]; bad: string[] } {
  const rows = new Map<string, PastedCost>();
  const bad: string[] = [];
  text.split(/\r?\n/).forEach((line, n) => {
    if (!line.trim()) return;
    const [sku = "", cost = "", goal = ""] = line.split(line.includes("\t") ? "\t" : ",").map((x) => x.trim());
    const c = parseAmount(cost);
    const g = goal ? parseGoal(goal) : null;
    if (n === 0 && c == null && !/\d/.test(cost)) return;
    if (!sku || c == null || (goal && !g)) bad.push(line.trim().slice(0, 80));
    else rows.set(sku, { sku, cost: c, goal: g });
  });
  return { rows: [...rows.values()], bad };
}

/** The day a new cost starts: a given date, else a correction of the current cost, else all past sales. */
export function costStart(existing: SkuCost[], from: string | null): string {
  return from ?? existing.map((c) => c.validFrom).sort().at(-1) ?? ALWAYS;
}

export const currentCost = (costs: SkuCost[], sku: string, on: string): SkuCost | null =>
  costs.filter((c) => c.sku === sku && c.validFrom <= on).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;

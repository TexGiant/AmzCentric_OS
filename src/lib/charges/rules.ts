import { parseTsv } from "@/lib/stock/rules";

/*
 * What Amazon charges a seller, from the Finances API (v0 listFinancialEvents). Pure, so it can be tested.
 * Amounts keep Amazon's sign: negative = taken from the seller, positive = paid to the seller.
 * Order IDs in the response are never read.
 */

export const FEE_KINDS = ["referral", "fulfillment", "storage", "inbound", "returns", "shipping", "promotions", "subscription", "other"] as const;
export type FeeKind = (typeof FEE_KINDS)[number];
/** sales / refunds = what buyers paid and got back; ads = advertising taken from the balance; reimbursements = Amazon pays the seller. */
export type ChargeKind = FeeKind | "sales" | "refunds" | "ads" | "reimbursements";

export const KIND_INFO: Record<FeeKind, { label: string; about: string }> = {
  referral: { label: "Referral fees", about: "Amazon's commission on each sale" },
  fulfillment: { label: "FBA fulfillment", about: "Pick, pack and ship, per unit" },
  storage: { label: "Storage", about: "Monthly, aged inventory and capacity fees" },
  inbound: { label: "Inbound shipping", about: "Placement and transport to Amazon's warehouses" },
  returns: { label: "Returns & removals", about: "Return processing, removals, disposal, liquidation" },
  shipping: { label: "Shipping & labels", about: "Purchased labels and shipping credits Amazon keeps" },
  promotions: { label: "Deals, coupons & Vine", about: "Fees for running promotions and reviews" },
  subscription: { label: "Subscription", about: "Selling plan" },
  other: { label: "Other charges", about: "Everything Amazon charged that fits none of the above" },
};
export const isFeeKind = (k: string): k is FeeKind => (FEE_KINDS as readonly string[]).includes(k);

export type ChargeRow = {
  currency: string;
  marketplace: string;
  kind: ChargeKind;
  type: string;
  onRefund: boolean;
  sku: string;
  amount: number;
  units: number;
};

/** First match wins. Anything unknown is "other" and still shown by Amazon's name. */
const FEE_RULES: Array<[RegExp, FeeKind]> = [
  [/storage|overage|capacity|agedinventory/i, "storage"],
  [/inbound|placement|partneredcarrier/i, "inbound"],
  [/return|removal|disposal|liquidation/i, "returns"],
  [/chargeback|postage|label/i, "shipping"],
  [/commission|closingfee|shippinghb|referral/i, "referral"],
  [/^fba|fulfil/i, "fulfillment"],
  [/coupon|deal|vine|reviewenrol/i, "promotions"],
  [/subscription/i, "subscription"],
];
export function feeKind(type: string): FeeKind {
  return FEE_RULES.find(([re]) => re.test(type.replace(/[\s_-]/g, "")))?.[1] ?? "other";
}

const LABELS: Record<string, string> = {
  Commission: "Referral fee",
  RefundCommission: "Refund administration fee",
  FBAPerUnitFulfillmentFee: "Fulfillment fee per unit",
  FBAPerOrderFulfillmentFee: "Fulfillment fee per order",
  FBAWeightBasedFee: "Weight-based fulfillment fee",
  FBAStorageFee: "Monthly storage",
  FBALongTermStorageFee: "Aged inventory (long-term) storage",
  FBACustomerReturnPerUnitFee: "Return processing fee",
  ShippingHB: "Referral fee on shipping",
  ShippingChargeback: "Shipping credit kept by Amazon",
  GiftwrapChargeback: "Gift wrap credit kept by Amazon",
};
/** "FBARemovalFee" → "FBA removal fee"; Amazon's name when it already reads well. */
export function chargeLabel(type: string, onRefund = false): string {
  const words = LABELS[type] ?? type.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const shouting = type.includes("_") && type === type.toUpperCase(); // WAREHOUSE_DAMAGE
  const text = LABELS[type] ?? words.split(" ").map((w, i) => (!shouting && w.length > 1 && w === w.toUpperCase() ? w : i === 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(" ");
  return onRefund && type !== "RefundCommission" ? `${text}, on refunded orders` : text;
}

// ── Reading Amazon's response ───────────────────────────────────────────

type Money = { CurrencyCode?: string; CurrencyAmount?: number | string };
type Fee = { FeeType?: string; FeeAmount?: Money };
type Charge = { ChargeType?: string; ChargeAmount?: Money };
type Promo = { PromotionAmount?: Money };
type Item = {
  SellerSKU?: string;
  QuantityShipped?: number;
  ItemChargeList?: Charge[];
  ItemChargeAdjustmentList?: Charge[];
  ItemFeeList?: Fee[];
  ItemFeeAdjustmentList?: Fee[];
  PromotionList?: Promo[];
  PromotionAdjustmentList?: Promo[];
};
type Shipment = {
  MarketplaceName?: string;
  OrderChargeList?: Charge[];
  OrderChargeAdjustmentList?: Charge[];
  ShipmentFeeList?: Fee[];
  ShipmentFeeAdjustmentList?: Fee[];
  OrderFeeList?: Fee[];
  OrderFeeAdjustmentList?: Fee[];
  ShipmentItemList?: Item[];
  ShipmentItemAdjustmentList?: Item[];
};
export type FinancialEvents = Record<string, unknown>;

/**
 * Not charges for selling: taxes Amazon collects or withholds, money moved between accounts, and
 * loans. ShipmentSettleEventList repeats orders that ShipmentEventList already has.
 */
const NOT_CHARGES = new Set([
  "ShipmentSettleEventList",
  "RetrochargeEventList",
  "NetworkComminglingTransactionEventList",
  "TDSReimbursementEventList",
  "TaxWithholdingEventList",
  "DebtRecoveryEventList",
  "LoanServicingEventList",
  "AdhocDisbursementEventList",
  "FailedAdhocDisbursementEventList",
  "PayWithAmazonEventList",
  "ServiceProviderCreditEventList",
]);
const isTax = (type: string) => /tax|^tcs|ebt/i.test(type);
/** Balance held back and released again between settlements: nothing was charged. */
const isReserve = (type: string) => /reserve/i.test(type);

const round = (n: number) => Math.round(n * 100) / 100;

/** One response page (or several, added up) → totals per type and SKU. `unknown` = event lists this code doesn't know. */
export function chargesFrom(pages: FinancialEvents[]): { rows: ChargeRow[]; unknown: string[] } {
  const totals = new Map<string, ChargeRow>();
  const unknown = new Set<string>();

  const add = (kind: ChargeKind, type: string, money: Money | undefined, o: { sku?: string; marketplace?: string; onRefund?: boolean; units?: number; sign?: 1 | -1 } = {}) => {
    const raw = Number(money?.CurrencyAmount ?? 0);
    if (!Number.isFinite(raw)) throw new Error(`Amazon sent an amount that isn't a number for ${type}`);
    const amount = o.sign ? o.sign * Math.abs(raw) : raw;
    if (!amount && !o.units) return;
    const row = { currency: money?.CurrencyCode ?? "", marketplace: o.marketplace ?? "", kind, type, onRefund: !!o.onRefund, sku: o.sku ?? "" };
    const key = JSON.stringify(Object.values(row));
    const cur = totals.get(key) ?? { ...row, amount: 0, units: 0 };
    cur.amount += amount;
    cur.units += o.units ?? 0;
    totals.set(key, cur);
  };
  const fees = (list: Fee[] | undefined, o: Parameters<typeof add>[3] = {}) => {
    for (const f of list ?? []) {
      const type = f.FeeType || "Unnamed fee";
      if (!isTax(type)) add(feeKind(type), type, f.FeeAmount, o);
    }
  };
  const charges = (kind: "sales" | "refunds", list: Charge[] | undefined, o: Parameters<typeof add>[3]) => {
    for (const c of list ?? []) {
      const type = c.ChargeType || "Unnamed charge";
      if (/^safe-?t/i.test(type)) add("reimbursements", type, c.ChargeAmount, o);
      else if (!isTax(type)) add(kind, type, c.ChargeAmount, o);
    }
  };
  const orders = (list: Shipment[], refund: boolean) => {
    const kind = refund ? "refunds" : "sales";
    for (const s of list) {
      const base = { marketplace: s.MarketplaceName ?? "", onRefund: refund };
      charges(kind, s.OrderChargeList, base);
      charges(kind, s.OrderChargeAdjustmentList, base);
      for (const l of [s.ShipmentFeeList, s.ShipmentFeeAdjustmentList, s.OrderFeeList, s.OrderFeeAdjustmentList]) fees(l, base);
      for (const i of [...(s.ShipmentItemList ?? []), ...(s.ShipmentItemAdjustmentList ?? [])]) {
        const o = { ...base, sku: i.SellerSKU ?? "" };
        charges(kind, i.ItemChargeList, o);
        charges(kind, i.ItemChargeAdjustmentList, o);
        fees(i.ItemFeeList, o);
        fees(i.ItemFeeAdjustmentList, o);
        for (const p of [...(i.PromotionList ?? []), ...(i.PromotionAdjustmentList ?? [])]) add(kind, "Promotion discount", p.PromotionAmount, o);
        const currency = [...(i.ItemChargeList ?? []).map((c) => c.ChargeAmount), ...(i.ItemFeeList ?? []).map((f) => f.FeeAmount)].find((m) => m?.CurrencyCode)?.CurrencyCode;
        if (!refund && i.QuantityShipped) add("sales", "Principal", { CurrencyCode: currency, CurrencyAmount: 0 }, { ...o, units: i.QuantityShipped });
      }
    }
  };

  for (const page of pages) {
    for (const [name, value] of Object.entries(page)) {
      if (!Array.isArray(value) || value.length === 0 || NOT_CHARGES.has(name)) continue;
      // Shapes from Amazon's published model (financesV0.json).
      const list = value as Array<Record<string, never>>;
      switch (name) {
        case "ShipmentEventList":
          orders(list, false);
          break;
        case "RefundEventList":
        case "GuaranteeClaimEventList":
        case "ChargebackEventList":
          orders(list, true);
          break;
        case "ServiceFeeEventList":
          for (const e of list) fees(e.FeeList, { sku: e.SellerSKU });
          break;
        case "ProductAdsPaymentEventList":
          for (const e of list) add("ads", "Advertising", e.transactionValue, { sign: /refund/i.test(e.transactionType) ? 1 : -1 });
          break;
        case "SellerDealPaymentEventList":
          for (const e of list) add("promotions", e.feeType || "Deal fee", e.totalAmount, { sign: -1 });
          break;
        case "CouponPaymentEventList":
          for (const e of list) add("promotions", "Coupon fee", e.TotalAmount, { sign: -1 });
          break;
        case "SellerReviewEnrollmentPaymentEventList":
          for (const e of list) add("promotions", "Review program enrollment", e.TotalAmount, { sign: -1 });
          break;
        case "AdjustmentEventList":
          for (const e of list) {
            const type: string = e.AdjustmentType || "Adjustment";
            if (isReserve(type) || isTax(type)) continue;
            // Clawbacks of a reimbursement come back negative and lower the same line.
            const kind = /reimburse|damage|lost|missing|compensat|clawback|safet|reward/i.test(type) ? "reimbursements" : feeKind(type);
            const items = (e.AdjustmentItemList ?? []) as Array<{ SellerSKU?: string; TotalAmount?: Money }>;
            const total = Number((e.AdjustmentAmount as Money | undefined)?.CurrencyAmount ?? 0);
            const split = items.reduce((s, i) => s + Number(i.TotalAmount?.CurrencyAmount ?? 0), 0);
            // Per SKU when the items add up to the event; otherwise the event's own total.
            if (items.length && Math.abs(split - total) < 0.01) for (const i of items) add(kind, type, i.TotalAmount, { sku: i.SellerSKU });
            else add(kind, type, e.AdjustmentAmount);
          }
          break;
        case "SAFETReimbursementEventList":
          for (const e of list) add("reimbursements", "SAFE-T claim", e.ReimbursedAmount);
          break;
        case "ChargeRefundEventList":
          for (const e of list) for (const t of (e.ChargeRefundTransactions ?? []) as Charge[]) add(feeKind(`${e.ReasonCode ?? ""}${t.ChargeType ?? ""}`), t.ChargeType || "Charge refund", t.ChargeAmount);
          break;
        case "FBALiquidationEventList":
          for (const e of list) {
            add("reimbursements", "Liquidation proceeds", e.LiquidationProceedsAmount);
            add("returns", "Liquidation fee", e.LiquidationFeeAmount, { sign: -1 });
          }
          break;
        case "RemovalShipmentEventList":
          for (const e of list)
            for (const i of (e.RemovalShipmentItemList ?? []) as Array<{ Revenue?: Money; FeeAmount?: Money }>) {
              add("reimbursements", "Liquidation proceeds", i.Revenue);
              add("returns", "Removal shipment fee", i.FeeAmount);
            }
          break;
        case "RemovalShipmentAdjustmentEventList":
          for (const e of list)
            for (const i of (e.RemovalShipmentItemAdjustmentList ?? []) as Array<{ RevenueAdjustment?: Money }>) add("reimbursements", "Liquidation adjustment", i.RevenueAdjustment);
          break;
        case "TrialShipmentEventList":
          for (const e of list) fees(e.FeeList, { sku: e.SKU });
          break;
        case "ImagingServicesFeeEventList":
          for (const e of list) fees(e.FeeList);
          break;
        case "ValueAddedServiceChargeEventList":
        case "CapacityReservationBillingEventList":
          for (const e of list) add(name.startsWith("Capacity") ? "storage" : feeKind(e.TransactionType ?? ""), e.TransactionType || "Service charge", e.TransactionAmount);
          break;
        case "RentalTransactionEventList":
          for (const e of list) {
            charges("sales", e.RentalChargeList, { marketplace: e.MarketplaceName });
            fees(e.RentalFeeList, { marketplace: e.MarketplaceName });
          }
          break;
        case "AffordabilityExpenseEventList":
        case "AffordabilityExpenseReversalEventList":
          for (const e of list) add("promotions", "Affordability promotion", e.TotalExpense, { sign: name.includes("Reversal") ? 1 : -1 });
          break;
        default:
          unknown.add(name);
      }
    }
  }
  const rows = [...totals.values()].map((r) => ({ ...r, amount: round(r.amount) })).filter((r) => r.amount || r.units);
  return { rows, unknown: [...unknown] };
}

// ── Which days to read ──────────────────────────────────────────────────

export const HISTORY_DAYS = 90;
/** Orders post late (Amazon says up to 48 hours, longer for deferred ones), so each day is read again at these ages. */
const REREAD_AT = [2, 4, 8, 15, 30];

const ageOn = (day: string, on: string) => Math.round((Date.parse(on) - Date.parse(day)) / 86_400_000);

/** Days to read now: missing ones first, then ones due another look; newest first. `fetched` = day → date it was last read. */
export function daysToRead(today: string, fetched: Map<string, string>): string[] {
  const missing: string[] = [];
  const again: string[] = [];
  for (let age = 1; age <= HISTORY_DAYS; age++) {
    const day = new Date(Date.parse(today) - age * 86_400_000).toISOString().slice(0, 10);
    const last = fetched.get(day);
    if (!last) missing.push(day);
    else if (REREAD_AT.some((a) => a <= age && a > ageOn(day, last))) again.push(day);
  }
  return [...missing, ...again];
}

// ── Fee preview report ──────────────────────────────────────────────────

export type FeePreview = { sku: string; asin: string; name: string; currency: string; price: number | null; referral: number | null; fulfillment: number | null; total: number | null };

export function parseFeePreview(text: string): FeePreview[] {
  const num = (v: string | undefined) => {
    const n = Number((v ?? "").trim());
    return !v?.trim() || !Number.isFinite(n) ? null : n; // "--" = Amazon has no estimate
  };
  const bySku = new Map<string, FeePreview>();
  for (const r of parseTsv(text)) {
    if (!r.sku) continue;
    bySku.set(r.sku, {
      sku: r.sku,
      asin: r.asin ?? "",
      name: r["product-name"] ?? "",
      currency: r.currency ?? "",
      price: num(r["your-price"]) ?? num(r["sales-price"]),
      referral: num(r["estimated-referral-fee-per-unit"]),
      // US / Canada name, then the European one.
      fulfillment: num(r["expected-fulfillment-fee-per-unit"]) ?? num(r["expected-domestic-fulfilment-fee-per-unit"]),
      total: num(r["estimated-fee-total"]),
    });
  }
  return [...bySku.values()];
}

// ── Page totals ─────────────────────────────────────────────────────────

/** Marketplace → the name Amazon puts on orders, and its currency. */
export const MARKETPLACES: Record<string, { name: string; currency: string; tz: string }> = {
  ATVPDKIKX0DER: { name: "Amazon.com", currency: "USD", tz: "America/Los_Angeles" },
  A2EUQ1WTGCTBG2: { name: "Amazon.ca", currency: "CAD", tz: "America/Los_Angeles" },
  A1AM78C64UM0Y8: { name: "Amazon.com.mx", currency: "MXN", tz: "America/Los_Angeles" },
  A2Q3Y263D00KWC: { name: "Amazon.com.br", currency: "BRL", tz: "America/Los_Angeles" },
  A1F83G8C2ARO7P: { name: "Amazon.co.uk", currency: "GBP", tz: "Europe/London" },
  A1PA6795UKMFR9: { name: "Amazon.de", currency: "EUR", tz: "Europe/London" },
  A13V1IB3VIYZZH: { name: "Amazon.fr", currency: "EUR", tz: "Europe/London" },
  APJ6JRA9NG5V4: { name: "Amazon.it", currency: "EUR", tz: "Europe/London" },
  A1RKKUPIHCS9HS: { name: "Amazon.es", currency: "EUR", tz: "Europe/London" },
  A1VC38T7YXB528: { name: "Amazon.co.jp", currency: "JPY", tz: "Asia/Tokyo" },
  A39IBJ37TRP1C6: { name: "Amazon.com.au", currency: "AUD", tz: "Asia/Tokyo" },
};

/** One marketplace's rows: its currency, leaving out orders tagged with another Amazon store (euro countries share a currency). */
export function forMarketplace(rows: ChargeRow[], marketplaceId: string): ChargeRow[] {
  const m = MARKETPLACES[marketplaceId];
  if (!m) return [];
  return rows.filter((r) => r.currency === m.currency && (!/^amazon\./i.test(r.marketplace) || r.marketplace.toLowerCase() === m.name.toLowerCase()));
}

export type FeeLine = { type: string; label: string; charged: number };
export type FeeGroup = { kind: FeeKind; charged: number; lines: FeeLine[] };
export type SkuFees = { sku: string; units: number; sales: number; refunds: number; charged: number; byKind: Partial<Record<FeeKind, number>>; reimbursed: number; perUnit: number | null };
export type FeeSummary = { units: number; sales: number; refunds: number; charged: number; ads: number; reimbursed: number; left: number; groups: FeeGroup[]; reimbursements: FeeLine[]; skus: SkuFees[] };

/** `charged` is positive when Amazon took money (a refunded fee lowers it). */
export function summarizeCharges(rows: ChargeRow[]): FeeSummary {
  const out = { units: 0, sales: 0, refunds: 0, charged: 0, ads: 0, reimbursed: 0 };
  const lines = new Map<string, FeeLine & { kind: FeeKind }>();
  const credits = new Map<string, FeeLine>();
  const skus = new Map<string, SkuFees & { orderFees: number }>();
  for (const r of rows) {
    let s = skus.get(r.sku);
    if (!s) skus.set(r.sku, (s = { sku: r.sku, units: 0, sales: 0, refunds: 0, charged: 0, byKind: {}, reimbursed: 0, perUnit: null, orderFees: 0 }));
    if (r.kind === "sales") {
      out.units += r.units;
      s.units += r.units;
      out.sales += r.amount;
      s.sales += r.amount;
    } else if (r.kind === "refunds") {
      out.refunds += r.amount;
      s.refunds += r.amount;
    } else if (r.kind === "ads") {
      out.ads -= r.amount;
    } else if (r.kind === "reimbursements") {
      out.reimbursed += r.amount;
      s.reimbursed += r.amount;
      const c = credits.get(r.type) ?? { type: r.type, label: chargeLabel(r.type), charged: 0 };
      c.charged -= r.amount;
      credits.set(r.type, c);
    } else {
      out.charged -= r.amount;
      s.charged -= r.amount;
      s.byKind[r.kind] = (s.byKind[r.kind] ?? 0) - r.amount;
      if (!r.onRefund && (r.kind === "referral" || r.kind === "fulfillment")) s.orderFees -= r.amount;
      const key = `${r.kind}|${r.type}|${r.onRefund}`;
      const l = lines.get(key) ?? { kind: r.kind, type: r.type, label: chargeLabel(r.type, r.onRefund), charged: 0 };
      l.charged -= r.amount;
      lines.set(key, l);
    }
  }
  const byAmount = (a: FeeLine, b: FeeLine) => b.charged - a.charged;
  const groups = FEE_KINDS.map((kind): FeeGroup => {
    const own = [...lines.values()].filter((l) => l.kind === kind).sort(byAmount);
    return { kind, charged: own.reduce((s, l) => s + l.charged, 0), lines: own.map(({ type, label, charged }) => ({ type, label, charged })) };
  })
    .filter((g) => g.lines.length)
    .sort((a, b) => b.charged - a.charged);
  return {
    ...out,
    left: out.sales + out.refunds - out.charged - out.ads + out.reimbursed,
    groups,
    reimbursements: [...credits.values()].sort((a, b) => a.charged - b.charged),
    skus: [...skus.values()].map(({ orderFees, ...s }) => ({ ...s, perUnit: s.units ? orderFees / s.units : null })).sort((a, b) => b.charged - a.charged),
  };
}

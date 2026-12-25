/* Product names, pictures and Amazon links. Pure, so the sync, the pages and the tests share it. */

/** One product in one marketplace, as looked up from Amazon. */
export type ProductInfo = { asin: string; title: string | null; imageUrl: string | null; country: string | null };

const SITES: Record<string, string> = {
  US: "com", CA: "ca", MX: "com.mx", BR: "com.br", UK: "co.uk", GB: "co.uk", DE: "de", FR: "fr", IT: "it", ES: "es", NL: "nl", SE: "se", PL: "pl", BE: "com.be",
  IE: "ie", TR: "com.tr", AE: "ae", SA: "sa", EG: "eg", ZA: "co.za", IN: "in", JP: "co.jp", AU: "com.au", SG: "sg",
}; // prettier-ignore

export const isAsin = (v: string) => /^[A-Z0-9]{10}$/.test(v);

/** The product page in its marketplace; null when the marketplace or ASIN isn't one we know. */
export function amazonUrl(asin: string, country: string | null | undefined): string | null {
  const site = country ? SITES[country.toUpperCase()] : undefined;
  return site && isAsin(asin) ? `https://www.amazon.${site}/dp/${asin}` : null;
}

/** Only pictures served by Amazon's own image hosts are shown. */
export function amazonImage(v: unknown): string | null {
  if (typeof v !== "string" || !URL.canParse(v)) return null;
  const u = new URL(v);
  return u.protocol === "https:" && /(^|\.)(media-amazon|images-amazon|ssl-images-amazon)\.com$/.test(u.hostname) ? u.href : null;
}

/** Ads API product metadata response → what we keep, for the ASINs we asked about (first title and picture win). */
export function parseMetadata(json: unknown, asked: string[]): Map<string, { title: string | null; imageUrl: string | null }> {
  const out = new Map(asked.map((a) => [a, { title: null as string | null, imageUrl: null as string | null }]));
  const list = (json as { ProductMetadataList?: unknown } | null)?.ProductMetadataList;
  for (const raw of Array.isArray(list) ? list : []) {
    const r = raw as Record<string, unknown>;
    const cur = out.get(String(r.asin ?? ""));
    if (!cur) continue;
    const title = typeof r.title === "string" ? r.title.replace(/\s+/g, " ").trim() : "";
    cur.title ??= title || null;
    cur.imageUrl ??= amazonImage(r.imageUrl);
  }
  return out;
}

/** One row per ASIN for a brand sold in several marketplaces: the US one first, then one with a title. */
export function pickInfo(rows: ProductInfo[]): Map<string, ProductInfo> {
  const rank = (r: ProductInfo) => (r.title ? 0 : 2) + (r.country === "US" ? 0 : 1);
  const out = new Map<string, ProductInfo>();
  for (const r of rows) {
    const cur = out.get(r.asin);
    if (!cur || rank(r) < rank(cur)) out.set(r.asin, r);
  }
  return out;
}

export type ProductLabel = { name: string; asin: string; sku: string | null; image: string | null; amazon: string | null };

/** What to call a product: Amazon's title, else its SKU, else the ASIN. The SKU isn't repeated when it's the name. */
export function productLabel(asin: string, sku: string | null | undefined, info: ProductInfo | undefined, countries: string[]): ProductLabel {
  const name = info?.title || sku || asin;
  // Without a lookup, link to the brand's own marketplace.
  const country = info?.country ?? (countries.includes("US") ? "US" : countries[0]);
  return { name, asin, sku: sku && sku !== name ? sku : null, image: info?.imageUrl ?? null, amazon: amazonUrl(asin, country) };
}

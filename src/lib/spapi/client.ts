import "server-only";
import { gunzipSync } from "node:zlib";
import { decryptSecret } from "@/lib/crypto";
import { requireEnv } from "@/lib/env";

/*
 * Selling Partner API (Seller Central) client: Login with Amazon tokens, requests with the
 * x-amz-access-token header, and the Reports API. Read-only: the app only requests reports.
 * Env: SPAPI_APP_ID (amzn1.sp.solution… / amzn1.sellerapps.app…), SPAPI_LWA_CLIENT_ID,
 * SPAPI_LWA_CLIENT_SECRET (the SP-API app's own LWA credentials, not the Ads API ones).
 */

export type SpRegion = "NA" | "EU" | "FE";

export const SP_REGIONS: Record<SpRegion, { label: string; api: string; consent: string }> = {
  NA: { label: "North America", api: "https://sellingpartnerapi-na.amazon.com", consent: "https://sellercentral.amazon.com" },
  EU: { label: "Europe", api: "https://sellingpartnerapi-eu.amazon.com", consent: "https://sellercentral-europe.amazon.com" },
  FE: { label: "Far East", api: "https://sellingpartnerapi-fe.amazon.com", consent: "https://sellercentral.amazon.co.jp" },
};
export const isSpRegion = (v: unknown): v is SpRegion => v === "NA" || v === "EU" || v === "FE";

export const US_MARKETPLACE = "ATVPDKIKX0DER";

export type SpAccount = { id: string; region: SpRegion; refresh_token: string };

export class SpApiError extends Error {
  status: number;
  body: string;
  constructor(message: string, status: number, body: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
/** Longest wait between two retries. */
export const MAX_RETRY_WAIT_MS = 8_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function spConfigured(): boolean {
  return !!(process.env.SPAPI_APP_ID && process.env.SPAPI_LWA_CLIENT_ID && process.env.SPAPI_LWA_CLIENT_SECRET);
}

/** Aborts a call at `deadline` (ms since epoch), so one hung call can't use up the function's time limit. */
const until = (deadline?: number) => (deadline ? AbortSignal.timeout(Math.max(1, deadline - Date.now())) : undefined);

async function lwa(params: Record<string, string>, deadline?: number): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const res = await fetch(LWA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: requireEnv("SPAPI_LWA_CLIENT_ID"), client_secret: requireEnv("SPAPI_LWA_CLIENT_SECRET") }),
    cache: "no-store",
    signal: until(deadline),
  });
  const text = await res.text();
  if (!res.ok) throw new SpApiError(`Seller Central token request failed (${res.status})`, res.status, text);
  return JSON.parse(text);
}

/** The spapi_oauth_code from the authorization redirect → tokens (the code lasts five minutes). */
export function exchangeSpCode(code: string, redirectUri: string) {
  return lwa({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function spAccessToken(account: SpAccount, deadline?: number): Promise<string> {
  const hit = tokenCache.get(account.id);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const res = await lwa({ grant_type: "refresh_token", refresh_token: decryptSecret(account.refresh_token) }, deadline);
  tokenCache.set(account.id, { token: res.access_token, expiresAt: Date.now() + res.expires_in * 1000 });
  return res.access_token;
}

/** SP-API call with retries on throttling (429, unless `retryThrottled` is false) and 5xx, within `deadline`. */
export async function spRequest<T>(
  account: SpAccount,
  path: string,
  opts: { method?: "GET" | "POST"; body?: unknown; deadline?: number; retryThrottled?: boolean } = {},
): Promise<T> {
  const token = await spAccessToken(account, opts.deadline);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(SP_REGIONS[account.region].api + path, {
      method: opts.method ?? "GET",
      headers: {
        "x-amz-access-token": token,
        "x-amz-date": new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
        "user-agent": "AmzCentricOS/1.0 (Language=TypeScript)",
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      cache: "no-store",
      signal: until(opts.deadline),
    });
    const wait = Math.min(1000 * 2 ** attempt, MAX_RETRY_WAIT_MS);
    const retryable = res.status >= 500 || (res.status === 429 && opts.retryThrottled !== false);
    if (retryable && attempt < 4 && (!opts.deadline || Date.now() + wait < opts.deadline)) {
      await sleep(wait);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new SpApiError(`SP-API ${opts.method ?? "GET"} ${path} → ${res.status}`, res.status, text);
    return (text ? JSON.parse(text) : null) as T;
  }
}

// ── Reports API (2021-06-30) ────────────────────────────────────────────

export type ReportStatus = "IN_QUEUE" | "IN_PROGRESS" | "DONE" | "CANCELLED" | "FATAL";

/** Not retried when throttled: Amazon refills about one report request a minute, so a few seconds' wait never helps. */
export async function createReport(
  account: SpAccount,
  spec: { reportType: string; marketplaceIds: string[]; dataStartTime?: string; dataEndTime?: string; reportOptions?: Record<string, string> },
  deadline?: number,
): Promise<string> {
  const res = await spRequest<{ reportId: string }>(account, "/reports/2021-06-30/reports", { method: "POST", body: spec, deadline, retryThrottled: false });
  return res.reportId;
}

export async function getReport(account: SpAccount, reportId: string, deadline?: number): Promise<{ processingStatus: ReportStatus; reportDocumentId?: string }> {
  return spRequest(account, `/reports/2021-06-30/reports/${encodeURIComponent(reportId)}`, { deadline });
}

/** Downloads a report document (gunzipped when Amazon compressed it) as text. */
export async function getReportDocument(account: SpAccount, documentId: string, deadline?: number): Promise<string> {
  const doc = await spRequest<{ url: string; compressionAlgorithm?: string }>(account, `/reports/2021-06-30/documents/${encodeURIComponent(documentId)}`, { deadline });
  const res = await fetch(doc.url, { cache: "no-store", signal: until(deadline) });
  if (!res.ok) throw new SpApiError(`Report download failed (${res.status})`, res.status, "");
  const buf = Buffer.from(await res.arrayBuffer());
  const raw = doc.compressionAlgorithm === "GZIP" ? gunzipSync(buf) : buf;
  return raw.toString("utf8");
}

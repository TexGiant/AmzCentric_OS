// Settings → Seller Central must answer before Vercel's 60 s limit, or the browser shows the crash screen. Run: npm test
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Under --conditions=react-server the browser build of next/navigation can't load; use Next's server build of it.
registerHooks({ resolve: (id, ctx, next) => next(id === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : id, ctx) });

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.SPAPI_LWA_CLIENT_ID = "test";
process.env.SPAPI_LWA_CLIENT_SECRET = "test";
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 1).toString("base64");

const { encryptSecret } = await import("../src/lib/crypto.ts");
const { requestSellerReports, pollSellerReports } = await import("../src/lib/spapi/sync.ts");
const { keepPage } = await import("../src/lib/keep-page.ts");

const START = Date.parse("2026-12-25T05:00:00Z");
const realFetch = globalThis.fetch;
const realSetTimeout = globalThis.setTimeout;
let now, amazonCalls, jobs, links, openJobs, amazon;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

before(() => {
  // A clock that jumps ahead by each retry wait, so the test measures time without spending it.
  mock.method(Date, "now", () => now);
  globalThis.setTimeout = (fn, ms, ...args) => {
    now += ms ?? 0;
    return realSetTimeout(fn, 0, ...args);
  };
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    const method = init.method ?? "GET";
    if (url.startsWith("https://api.amazon.com/")) return json({ access_token: "t", expires_in: 3600 });
    if (url.startsWith("https://sellingpartnerapi-na")) {
      amazonCalls++;
      return amazon(url);
    }
    if (url.includes("/brand_sp_links")) return json(links);
    if (url.includes("/sp_report_jobs")) {
      if (method !== "GET") jobs.push({ method, ...JSON.parse(init.body) });
      return json(method === "GET" && url.includes("report_id=not.is.null") ? openJobs : []);
    }
    throw new Error(`unexpected call ${method} ${url}`);
  };
});
after(() => {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
  mock.restoreAll();
});
const link = (brand, account) => ({ brand_slug: brand, marketplace_id: "ATVPDKIKX0DER", account: { id: account, region: "NA", refresh_token: encryptSecret("r") } });
beforeEach(() => {
  now = START;
  amazonCalls = 0;
  jobs = [];
  openJobs = [];
  links = [link("harbor-pine", "acc-1")];
  amazon = () => json({ errors: [{ code: "QuotaExceeded" }] }, 429);
});

test("linking a brand while Amazon is throttling answers quickly and marks nothing as failed", async () => {
  const r = await requestSellerReports({ brands: ["harbor-pine"], backfill: true, today: "2026-12-25" });
  assert.ok(now - START < 20_000, `took ${(now - START) / 1000} s of the page's 60 s`);
  assert.equal(amazonCalls, 1, "stops asking an account once it is throttled");
  assert.equal(r.requested, 0);
  assert.ok(r.postponed > 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(jobs, [], "postponed reports are not stored, so the next run asks again");
});

test("one throttled seller account doesn't hold back another", async () => {
  links = [link("harbor-pine", "acc-1"), link("lumen-labs", "acc-2")];
  let first = true;
  amazon = () => {
    if (first) {
      first = false;
      return json({}, 429);
    }
    return json({ reportId: "1" });
  };
  const r = await requestSellerReports({ today: "2026-12-25" });
  assert.ok(r.requested > 0);
  assert.ok(jobs.every((j) => j.brand_slug === "lumen-labs"));
});

test("requests stop at the deadline when Amazon is failing", async () => {
  amazon = () => json({}, 503);
  const r = await requestSellerReports({ backfill: true, today: "2026-12-25", deadline: START + 20_000 });
  assert.ok(now - START <= 20_000, `took ${(now - START) / 1000} s`);
  assert.ok(r.postponed + r.errors.length > 0);
});

test("a report check cut short by the deadline stays open for the next poll", async () => {
  openJobs = [{ id: "j1", brand_slug: "harbor-pine", report_type: "GET_RESERVED_INVENTORY_DATA", data_start: "2026-12-25", data_end: "2026-12-25", report_id: "1", status: "requested" }];
  const r = await pollSellerReports({ deadline: START + 5_000 });
  assert.ok(now - START <= 5_000);
  assert.equal(r.failed, 0);
  assert.equal(r.waiting, 1);
  assert.deepEqual(jobs, []);
});

test("a form whose answer never arrives shows an error instead of crashing the page", async () => {
  const lost = keepPage(async () => {
    throw new Error("An unexpected response was received from the server.");
  });
  assert.match((await lost({}, new FormData())).error, /No answer from the server/);
  const fine = keepPage(async () => ({ ok: true, message: "Linked." }));
  assert.deepEqual(await fine({}, new FormData()), { ok: true, message: "Linked." });
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
  await assert.rejects(keepPage(async () => { throw redirect; })({}, new FormData()), redirect);
});

// Product names, pictures and Amazon links. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { amazonImage, amazonUrl, parseMetadata, pickInfo, productLabel } from "../src/lib/products/rules.ts";

const A = "B0TEST0001";
const IMG = "https://m.media-amazon.com/images/I/test.jpg";

test("Amazon links go to the product's own marketplace, and only for real ASINs", () => {
  assert.equal(amazonUrl(A, "US"), `https://www.amazon.com/dp/${A}`);
  assert.equal(amazonUrl(A, "UK"), `https://www.amazon.co.uk/dp/${A}`);
  assert.equal(amazonUrl(A, "XX"), null);
  assert.equal(amazonUrl("../gp/cart", "US"), null);
});

test("only pictures on Amazon's image hosts are kept", () => {
  assert.equal(amazonImage(IMG), IMG);
  for (const bad of ["http://m.media-amazon.com/a.jpg", "https://media-amazon.com.example.com/a.jpg", "https://evilmedia-amazon.com/a.jpg", "javascript:alert(1)", "", null]) assert.equal(amazonImage(bad), null);
});

test("metadata response: one entry per ASIN asked for, null when Amazon has nothing", () => {
  const m = parseMetadata(
    {
      ProductMetadataList: [
        { asin: A, sku: "HAR-001", title: "  Harbor & Pine   Cutting Board ", imageUrl: IMG },
        { asin: A, sku: "HAR-001-B", title: "Second SKU", imageUrl: null },
        { asin: "B0OTHER001", title: "Not asked for" },
      ],
    },
    [A, "B0TEST0002"],
  );
  assert.deepEqual([...m], [[A, { title: "Harbor & Pine Cutting Board", imageUrl: IMG }], ["B0TEST0002", { title: null, imageUrl: null }]]);
  assert.equal(parseMetadata(null, [A]).get(A).title, null);
});

test("a product in several marketplaces uses the US listing, unless only another one has a title", () => {
  const row = (country, title) => ({ asin: A, title, imageUrl: null, country });
  assert.equal(pickInfo([row("CA", "Canada"), row("US", "States")]).get(A).title, "States");
  assert.equal(pickInfo([row("US", null), row("CA", "Canada")]).get(A).country, "CA");
});

test("the name falls back from title to SKU to ASIN, without repeating the SKU", () => {
  const info = { asin: A, title: "Cutting Board", imageUrl: IMG, country: "CA" };
  assert.deepEqual(productLabel(A, "HAR-001", info, ["US"]), { name: "Cutting Board", asin: A, sku: "HAR-001", image: IMG, amazon: `https://www.amazon.ca/dp/${A}` });
  assert.deepEqual(productLabel(A, "HAR-001", undefined, ["UK"]), { name: "HAR-001", asin: A, sku: null, image: null, amazon: `https://www.amazon.co.uk/dp/${A}` });
  assert.equal(productLabel(A, null, undefined, ["DE", "US"]).amazon, `https://www.amazon.com/dp/${A}`);
  assert.equal(productLabel(A, null, undefined, []).amazon, null);
});

test("the sync asks Amazon per profile, saves what it finds, and leaves a failed profile for next time", async (t) => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "http://db.test",
    SUPABASE_SERVICE_ROLE_KEY: "test",
    AMAZON_ADS_CLIENT_ID: "client",
    AMAZON_ADS_CLIENT_SECRET: "test",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
  const { encryptSecret } = await import("../src/lib/crypto.ts");
  const { syncProductInfo } = await import("../src/lib/products/sync.ts");
  const account = { id: "a1", region: "NA", refresh_token: encryptSecret("refresh") };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const lookups = [];
  const saved = [];
  let migrated = true;
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = String(input);
    if (url.includes("/rpc/product_info_todo"))
      return migrated ? json([{ profile_id: "p1", asin: A }, { profile_id: "p1", asin: "B0TEST0002" }, { profile_id: "p2", asin: "B0TEST0003" }]) : json({ code: "PGRST202", message: "not found" }, 404);
    if (url.includes("/amazon_profiles")) return json([{ profile_id: "p1", account }, { profile_id: "p2", account }]);
    if (url.includes("/product_info")) return saved.push(...JSON.parse(init.body)), new Response(null, { status: 201 });
    if (url.includes("/auth/o2/token")) return json({ access_token: "t", expires_in: 3600 });
    assert.equal(url, "https://advertising-api.amazon.com/product/metadata");
    const h = new Headers(init.headers);
    lookups.push({ profile: h.get("Amazon-Advertising-API-Scope"), asins: JSON.parse(init.body).asins });
    return h.get("Amazon-Advertising-API-Scope") === "p2" ? json({ message: "no access" }, 403) : json({ ProductMetadataList: [{ asin: A, title: "Cutting Board", imageUrl: IMG }] });
  });

  const r = await syncProductInfo();
  assert.deepEqual(lookups, [{ profile: "p1", asins: [A, "B0TEST0002"] }, { profile: "p2", asins: ["B0TEST0003"] }]);
  assert.deepEqual(saved.map((s) => [s.profile_id, s.asin, s.title]), [["p1", A, "Cutting Board"], ["p1", "B0TEST0002", null]]);
  assert.deepEqual([r.checked, r.named, r.errors.length], [2, 1, 1]);

  migrated = false;
  assert.match((await syncProductInfo()).skipped, /0016/);
});

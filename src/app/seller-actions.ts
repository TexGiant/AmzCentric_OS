"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { isDemoMode } from "@/lib/env";
import { can, isAdmin } from "@/lib/rbac";
import { spConfigured, US_MARKETPLACE } from "@/lib/spapi/client";
import { pollSellerReports, requestSellerReports } from "@/lib/spapi/sync";
import { REGIONS, normalizeState, type Region } from "@/lib/stock/rules";
import { demoZipChecks } from "@/lib/stock/store";
import { createAdminClient } from "@/lib/supabase/admin";

export type FormState = { ok?: boolean; error?: string; message?: string };

const NO: FormState = { error: "You don't have access to do that." };
const DEMO: FormState = { error: "Demo mode: connect Supabase and Seller Central to save this." };
const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
/** The settings page's functions stop at 60 s; finish well before, or the browser gets no answer and the page crashes. */
const REQUEST_MS = 20_000;
const POLL_MS = 40_000;
const postponedNote = (n: number) => `${n} more couldn't be requested yet (Amazon allows about one new report a minute once its limit is reached)`;
const MARKETPLACE = /^[A-Z0-9]{10,16}$/;

function refresh() {
  revalidatePath("/settings/seller-central");
  revalidatePath("/dashboard", "layout");
}

async function admin() {
  const a = await requireAccess();
  return isAdmin(a) ? a : null;
}

/** Link a brand to a connected seller account + marketplace (or unlink). Linking queues a first backfill. */
export async function linkBrandAction(_: FormState, form: FormData): Promise<FormState> {
  const started = Date.now();
  const a = await admin();
  if (!a) return NO;
  if (isDemoMode()) return DEMO;
  const brand = str(form, "brand");
  const account = str(form, "account");
  const marketplace = str(form, "marketplace") || US_MARKETPLACE;
  const db = createAdminClient();
  if (!account) {
    const { error } = await db.from("brand_sp_links").delete().eq("brand_slug", brand);
    if (error) return { error: error.message };
    await audit({ action: "seller.unlink", actor: a, brand });
    refresh();
    return { ok: true, message: "Unlinked." };
  }
  if (!MARKETPLACE.test(marketplace)) return { error: "Marketplace ID looks wrong (US is ATVPDKIKX0DER)." };
  const { error } = await db.from("brand_sp_links").upsert({ brand_slug: brand, sp_account_id: account, marketplace_id: marketplace, updated_at: new Date().toISOString() });
  if (error) return { error: error.message };
  await audit({ action: "seller.link", actor: a, brand, detail: { account, marketplace } });
  let note = "";
  if (spConfigured()) {
    const r = await requestSellerReports({ brands: [brand], backfill: true, deadline: started + REQUEST_MS });
    note = r.errors.length ? ` First reports couldn't be requested: ${r.errors[0]}` : ` Requested ${r.requested} reports; data appears within an hour or two.`;
    if (r.postponed) note += ` ${postponedNote(r.postponed)}: press Save again in about 15 minutes.`;
  }
  refresh();
  return { ok: true, message: `Linked.${note}` };
}

export async function renameSellerAction(form: FormData): Promise<void> {
  const a = await admin();
  if (!a || isDemoMode()) return;
  const id = str(form, "id");
  const name = str(form, "name").slice(0, 80);
  if (!id || !name) return;
  await createAdminClient().from("sp_accounts").update({ name }).eq("id", id);
  await audit({ action: "seller.rename", actor: a, target: id, detail: { name } });
  refresh();
}

export async function disconnectSellerAction(form: FormData): Promise<void> {
  const a = await admin();
  if (!a || isDemoMode()) return;
  const id = str(form, "id");
  if (!id) return;
  await createAdminClient().from("sp_accounts").delete().eq("id", id);
  await audit({ action: "seller.disconnect", actor: a, target: id });
  refresh();
}

/** Request today's reports and collect any finished ones now, instead of waiting for the crons. */
export async function syncSellerNowAction(_: FormState, form: FormData): Promise<FormState> {
  const started = Date.now();
  const a = await admin();
  if (!a) return NO;
  if (isDemoMode()) return { ok: true, message: "Demo mode: syncing runs against Seller Central only when connected." };
  if (!spConfigured()) return { error: "The SP-API app isn't set up yet (SPAPI_APP_ID, SPAPI_LWA_CLIENT_ID, SPAPI_LWA_CLIENT_SECRET in Vercel)." };
  const brand = str(form, "brand") || undefined;
  const req = await requestSellerReports({ brands: brand ? [brand] : undefined, deadline: started + REQUEST_MS });
  const poll = await pollSellerReports({ brands: brand ? [brand] : undefined, deadline: started + POLL_MS });
  await audit({ action: "seller.sync", actor: a, brand: brand ?? null, detail: { requested: req.requested, stored: poll.stored } });
  refresh();
  const later = req.postponed ? ` ${postponedNote(req.postponed)}: press Sync now again in about 15 minutes.` : "";
  const errs = [...req.errors, ...poll.errors];
  if (errs.length) return { error: `Requested ${req.requested}, stored ${poll.stored} rows; ${errs.length} problem(s): ${errs[0]}.${later}` };
  return { ok: true, message: `Requested ${req.requested} report(s), stored ${poll.stored} rows, ${poll.waiting} still processing at Amazon (collected every 30 minutes).${later}` };
}

/** Correct a fulfillment center's location (the airport-code guess can be off, or the code unknown). */
export async function saveFcRegionAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await admin();
  if (!a) return NO;
  if (isDemoMode()) return DEMO;
  const fc = str(form, "fc").toUpperCase();
  const state = normalizeState(str(form, "state"));
  const region = str(form, "region") as Region;
  if (!/^[A-Z0-9]{3,6}$/.test(fc)) return { error: "FC code looks wrong (e.g. ONT8)." };
  if (!REGIONS.includes(region)) return { error: "Pick a region." };
  const { error } = await createAdminClient().from("fc_regions").upsert({ fc, state, region, note: str(form, "note").slice(0, 120) || null });
  if (error) return { error: error.message };
  await audit({ action: "seller.fc_region", actor: a, target: fc, detail: { state, region } });
  refresh();
  return { ok: true, message: `${fc} → ${region}.` };
}

/** Anyone with Stock & Prime on the brand: log what the product page promised from a zip code. */
export async function addZipCheckAction(_: FormState, form: FormData): Promise<FormState> {
  const a = await requireAccess();
  const brand = str(form, "brand");
  if (!can(a, "catalog_inventory", brand)) return NO;
  const asin = str(form, "asin").toUpperCase();
  const zip = str(form, "zip");
  const checkedOn = str(form, "checked_on");
  const daysRaw = str(form, "delivery_days");
  const primeRaw = str(form, "prime");
  if (!/^[A-Z0-9]{10}$/.test(asin)) return { error: "Pick the ASIN." };
  if (!/^\d{5}$/.test(zip)) return { error: "Zip code: 5 digits." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)) return { error: "Pick the date." };
  const deliveryDays = daysRaw === "" ? null : Number(daysRaw);
  if (deliveryDays != null && (!Number.isInteger(deliveryDays) || deliveryDays < 0 || deliveryDays > 60)) return { error: "Delivery days: 0–60." };
  const prime = primeRaw === "yes" ? true : primeRaw === "no" ? false : null;
  const note = str(form, "note").slice(0, 300) || null;
  if (isDemoMode()) {
    const list = demoZipChecks().get(brand) ?? [];
    list.unshift({ id: randomUUID(), asin, zip, checkedOn, deliveryDays, prime, note, author: a.email });
    demoZipChecks().set(brand, list);
  } else {
    const { error } = await createAdminClient()
      .from("zip_checks")
      .insert({ brand_slug: brand, asin, zip, checked_on: checkedOn, delivery_days: deliveryDays, prime, note, author_email: a.email });
    if (error) return { error: error.message };
  }
  await audit({ action: "stock.zip_check", actor: a, brand, target: asin, detail: { zip, delivery_days: deliveryDays, prime } });
  revalidatePath(`/dashboard/${brand}/inventory`);
  return { ok: true, message: "Saved." };
}

"use client";

import { useActionState, useEffect, useRef } from "react";
import { addZipCheckAction, linkBrandAction, saveFcRegionAction, syncSellerNowAction, type FormState } from "@/app/seller-actions";
import { PendingButton } from "@/components/settings-forms";
import { buttonClass, cn, inputClass, selectClass } from "@/components/ui";
import { keepPage } from "@/lib/keep-page";
import { REGIONS } from "@/lib/stock/rules";

const linkBrand = keepPage(linkBrandAction);
const syncSellerNow = keepPage(syncSellerNowAction);

function Status({ state }: { state: FormState }) {
  if (state.error) return <p className="text-xs font-semibold text-bad">{state.error}</p>;
  if (state.message) return <p className="text-xs font-semibold text-good">{state.message}</p>;
  return null;
}

export function LinkBrandForm({
  brand,
  name,
  accounts,
  current,
}: {
  brand: string;
  name: string;
  accounts: Array<{ id: string; name: string }>;
  current: { accountId: string; marketplaceId: string } | null;
}) {
  const [state, action] = useActionState(linkBrand, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 px-6 py-3.5">
      <input type="hidden" name="brand" value={brand} />
      <div className="w-44 text-sm font-bold text-ink">{name}</div>
      <label className="text-xs font-semibold text-muted">
        Seller account
        <select name="account" defaultValue={current?.accountId ?? ""} className={cn(selectClass, "mt-1 h-9 w-56 text-sm")}>
          <option value="">Not linked</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-semibold text-muted">
        Marketplace ID
        <input name="marketplace" defaultValue={current?.marketplaceId ?? "ATVPDKIKX0DER"} className={cn(inputClass, "mt-1 h-9 w-44 text-sm")} />
      </label>
      <PendingButton pendingText="Saving…" className={cn(buttonClass.secondary, buttonClass.small)}>
        Save
      </PendingButton>
      <div className="basis-full">
        <Status state={state} />
      </div>
    </form>
  );
}

export function SyncSellerNowForm({ brand }: { brand?: string }) {
  const [state, action] = useActionState(syncSellerNow, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      {brand && <input type="hidden" name="brand" value={brand} />}
      <PendingButton pendingText="Syncing…" className={cn(buttonClass.secondary, buttonClass.small)}>
        Sync now
      </PendingButton>
      <Status state={state} />
    </form>
  );
}

export function FcRegionForm() {
  const [state, action, pending] = useActionState(saveFcRegionAction, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 px-6 py-4">
      <label className="text-xs font-semibold text-muted">
        FC code
        <input name="fc" required placeholder="e.g. XLX7" className={cn(inputClass, "mt-1 h-9 w-28 text-sm uppercase")} />
      </label>
      <label className="text-xs font-semibold text-muted">
        State
        <input name="state" placeholder="e.g. NY" className={cn(inputClass, "mt-1 h-9 w-24 text-sm uppercase")} />
      </label>
      <label className="text-xs font-semibold text-muted">
        Region
        <select name="region" className={cn(selectClass, "mt-1 h-9 w-40 text-sm")}>
          {REGIONS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <label className="text-xs font-semibold text-muted">
        Note
        <input name="note" maxLength={120} className={cn(inputClass, "mt-1 h-9 w-56 text-sm")} />
      </label>
      <button className={cn(buttonClass.secondary, buttonClass.small)} disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function ZipCheckForm({ brand, asins, today }: { brand: string; asins: Array<{ asin: string; label: string }>; today: string }) {
  const [state, action, pending] = useActionState(addZipCheckAction, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="flex flex-wrap items-end gap-3 px-6 py-4">
      <input type="hidden" name="brand" value={brand} />
      <label className="text-xs font-semibold text-muted">
        ASIN
        <select name="asin" className={cn(selectClass, "mt-1 h-9 w-64 text-sm")}>
          {asins.map((a) => (
            <option key={a.asin} value={a.asin}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-semibold text-muted">
        Zip
        <input name="zip" required inputMode="numeric" pattern="\d{5}" placeholder="10001" className={cn(inputClass, "mt-1 h-9 w-24 text-sm")} />
      </label>
      <label className="text-xs font-semibold text-muted">
        Checked on
        <input type="date" name="checked_on" defaultValue={today} className={cn(inputClass, "mt-1 h-9 w-40 text-sm")} />
      </label>
      <label className="text-xs font-semibold text-muted">
        Delivery in (days)
        <input name="delivery_days" type="number" min={0} max={60} className={cn(inputClass, "mt-1 h-9 w-24 text-sm")} />
      </label>
      <label className="text-xs font-semibold text-muted">
        Prime badge
        <select name="prime" defaultValue="" className={cn(selectClass, "mt-1 h-9 w-28 text-sm")}>
          <option value="">—</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </label>
      <label className="text-xs font-semibold text-muted">
        Note
        <input name="note" maxLength={300} placeholder="e.g. 'Arrives Dec 12', no Prime" className={cn(inputClass, "mt-1 h-9 w-56 text-sm")} />
      </label>
      <button className={cn(buttonClass.secondary, buttonClass.small)} disabled={pending}>
        {pending ? "Saving…" : "Log check"}
      </button>
      <Status state={state} />
    </form>
  );
}

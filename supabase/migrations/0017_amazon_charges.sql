-- AmzCentric OS — what Amazon charges each connected seller account, and for what.
--   sp_charges      daily totals per seller account × charge type × SKU (Finances API).
--                   Signed the way Amazon does it: negative = taken from the seller, positive = paid to them.
--                   No order IDs, buyer, bank or payout details are stored.
--   sp_charge_days  which days have been read, and when (days are read again as late orders post)
--   sp_charge_sync  the last problem per seller account, if any
--   sp_fee_preview  Amazon's estimated fees per unit for each SKU (FBA fee preview report)
-- Read: admins only; the app reads with the service role after checking the "fees" permission and the brand.
-- Run once in the Supabase SQL editor, after 0012. Safe to re-run.

create table if not exists public.sp_charges (
  sp_account_id uuid not null references public.sp_accounts(id) on delete cascade,
  day           date not null,
  currency      text not null,
  marketplace   text not null default '',   -- e.g. Amazon.com; '' = charged to the account as a whole
  kind          text not null,              -- sales, refunds, referral, fulfillment, storage, …
  type          text not null,              -- Amazon's own name for the charge
  on_refund     boolean not null default false,
  sku           text not null default '',   -- '' = not tied to one SKU
  amount        numeric(14, 2) not null default 0,
  units         int not null default 0,     -- units shipped (sales rows only)
  primary key (sp_account_id, day, currency, marketplace, kind, type, on_refund, sku)
);

create table if not exists public.sp_charge_days (
  sp_account_id uuid not null references public.sp_accounts(id) on delete cascade,
  day           date not null,
  fetched_at    timestamptz not null default now(),
  primary key (sp_account_id, day)
);

create table if not exists public.sp_charge_sync (
  sp_account_id uuid primary key references public.sp_accounts(id) on delete cascade,
  denied        boolean not null default false,   -- Amazon refused access (missing role or approval withdrawn)
  error         text not null,
  failed_at     timestamptz not null default now()
);

create table if not exists public.sp_fee_preview (
  sp_account_id   uuid not null references public.sp_accounts(id) on delete cascade,
  marketplace_id  text not null,
  sku             text not null,
  asin            text,
  product_name    text,
  currency        text,
  price           numeric(14, 2),
  referral_fee    numeric(14, 2),
  fulfillment_fee numeric(14, 2),
  total_fee       numeric(14, 2),
  snapshot_date   date not null,
  primary key (sp_account_id, marketplace_id, sku)
);

do $$
declare t text;
begin
  foreach t in array array['sp_charges', 'sp_charge_days', 'sp_charge_sync', 'sp_fee_preview'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
    execute format('create policy rbac_read on public.%I for select to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;

-- Replace one day in a single transaction, so a day is never half stored.
create or replace function public.store_sp_charges(p_account uuid, p_day date, p_rows jsonb)
returns void
language plpgsql security invoker set search_path = public
as $$
begin
  -- Two runs can overlap; the second waits for the first.
  perform pg_advisory_xact_lock(hashtext('sp_charges:' || p_account::text));
  delete from public.sp_charges where sp_account_id = p_account and day = p_day;
  insert into public.sp_charges (sp_account_id, day, currency, marketplace, kind, type, on_refund, sku, amount, units)
  select p_account, p_day, r.currency, r.marketplace, r.kind, r.type, r.on_refund, r.sku, r.amount, r.units
  from jsonb_to_recordset(p_rows) as r(currency text, marketplace text, kind text, type text, on_refund boolean, sku text, amount numeric, units int);
  insert into public.sp_charge_days (sp_account_id, day, fetched_at) values (p_account, p_day, now())
  on conflict (sp_account_id, day) do update set fetched_at = excluded.fetched_at;
end $$;

-- Totals for a range as one JSON value, so the API's row limit can never cut a total short.
create or replace function public.sp_charge_totals(p_account uuid, p_from date, p_to date)
returns jsonb
language sql stable security invoker set search_path = public
as $$
  select jsonb_build_object(
    'days', (select count(*) from public.sp_charge_days where sp_account_id = p_account and day between p_from and p_to),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select currency, marketplace, kind, type, on_refund, sku, sum(amount) as amount, sum(units) as units
        from public.sp_charges
        where sp_account_id = p_account and day between p_from and p_to
        group by currency, marketplace, kind, type, on_refund, sku
      ) x), '[]'::jsonb));
$$;

revoke execute on function public.store_sp_charges(uuid, date, jsonb), public.sp_charge_totals(uuid, date, date) from public, anon, authenticated;
grant execute on function public.store_sp_charges(uuid, date, jsonb), public.sp_charge_totals(uuid, date, date) to service_role;

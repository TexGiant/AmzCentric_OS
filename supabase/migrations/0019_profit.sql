-- AmzCentric OS — what the team enters so the app can work out profit per SKU.
--   sku_costs     product cost per unit (landed), from a date on, so past profit keeps the cost of its time
--   sku_goals     profit goal per SKU: a margin, or an amount per month
--   brand_expenses  costs Amazon doesn't charge (3PL, software, …), one-off or monthly, for one SKU or the brand
-- Read: admins only; the app reads and writes with the service role after checking the "fees" permission and the brand.
-- Run once in the Supabase SQL editor, after 0017. Safe to re-run.

create table if not exists public.sku_costs (
  brand_slug text not null references public.brands(slug) on delete cascade,
  sku        text not null,
  valid_from date not null,
  unit_cost  numeric(12, 4) not null check (unit_cost >= 0),
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (brand_slug, sku, valid_from)
);

create table if not exists public.sku_goals (
  brand_slug text not null references public.brands(slug) on delete cascade,
  sku        text not null,
  kind       text not null check (kind in ('margin', 'month')),
  value      numeric(14, 4) not null,        -- margin: 0.25 = 25%; month: amount per month
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (brand_slug, sku)
);

create table if not exists public.brand_expenses (
  id         uuid primary key default gen_random_uuid(),
  brand_slug text not null references public.brands(slug) on delete cascade,
  name       text not null,
  category   text not null check (category in ('3pl', 'freight', 'software', 'services', 'other')),
  amount     numeric(14, 2) not null check (amount > 0),
  frequency  text not null check (frequency in ('once', 'monthly')),
  starts_on  date not null,
  ends_on    date check (ends_on is null or ends_on >= starts_on),
  sku        text,                           -- null = shared by the brand's SKUs
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists brand_expenses_brand_idx on public.brand_expenses (brand_slug, starts_on);

do $$
declare t text;
begin
  foreach t in array array['sku_costs', 'sku_goals', 'brand_expenses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
    execute format('create policy rbac_read on public.%I for select to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;

-- Units shipped per day and SKU, as one JSON value (not cut by the API's row limit): a cost can change mid-range.
create or replace function public.sp_sku_units(p_account uuid, p_from date, p_to date)
returns jsonb
language sql stable security invoker set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
    select day, sku, currency, marketplace, sum(units) as units
    from public.sp_charges
    where sp_account_id = p_account and day between p_from and p_to and units <> 0
    group by day, sku, currency, marketplace
  ) x;
$$;
revoke execute on function public.sp_sku_units(uuid, date, date) from public, anon, authenticated;
grant execute on function public.sp_sku_units(uuid, date, date) to service_role;

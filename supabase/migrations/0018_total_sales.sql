-- AmzCentric OS — total sales (ads + organic) from Seller Central's order metrics.
--   sales_daily   ordered sales, units and orders per day: the whole seller account (asin = '')
--                 and each product. Days without sales are stored for the account, not for products.
--   sales_hourly  the same per hour for the account, for the last few weeks
--   sales_sync    what has been read so far, and what stopped it
-- Organic sales aren't stored: they are total minus ad-attributed sales, worked out when shown.
-- Read: people who can see the brand. Writes go through the server (service role).
-- Run once in the Supabase SQL editor, after 0015. Safe to re-run.

create table if not exists public.sales_daily (
  brand_slug     text not null references public.brands(slug) on delete cascade,
  marketplace_id text not null,
  asin           text not null default '',      -- '' = the whole seller account
  date           date not null,                 -- marketplace time
  sp_account_id  uuid not null references public.sp_accounts(id) on delete cascade,
  sales          numeric(14, 2) not null default 0,
  units          int not null default 0,
  orders         int not null default 0,
  primary key (brand_slug, marketplace_id, asin, date)
);

create table if not exists public.sales_hourly (
  brand_slug     text not null references public.brands(slug) on delete cascade,
  marketplace_id text not null,
  date           date not null,
  hour           int not null check (hour between 0 and 23),
  sp_account_id  uuid not null references public.sp_accounts(id) on delete cascade,
  sales          numeric(14, 2) not null default 0,
  units          int not null default 0,
  orders         int not null default 0,
  primary key (brand_slug, marketplace_id, date, hour)
);

create table if not exists public.sales_sync (
  brand_slug     text not null references public.brands(slug) on delete cascade,
  marketplace_id text not null,
  asin           text not null default '',
  sp_account_id  uuid references public.sp_accounts(id) on delete cascade,
  from_date      date,                          -- days stored: from_date … through_date, no gaps
  through_date   date,
  problem        text,                          -- a code from src/lib/sales/rules.ts, null when the last read worked
  tried_at       timestamptz not null default now(),
  primary key (brand_slug, marketplace_id, asin)
);

do $$
declare t text;
begin
  foreach t in array array['sales_daily', 'sales_hourly', 'sales_sync'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
    execute format(
      'create policy rbac_read on public.%I for select to authenticated using (brand_slug = any ((select public.my_brands())::text[]))', t);
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────
-- Reads (RLS applies)
-- ─────────────────────────────────────────────────────────────────────

-- Same columns as before; total_* now come from sales_daily. A day has a total only when every
-- enabled marketplace of the brand has one: a total for the US next to ad sales for US + Canada
-- would make organic sales wrong. Days with sales but no ads are included inside the period the
-- ad reports cover, so a day whose ad report is late is still missing (the pages rely on that).
create or replace function public.brand_daily(p_brand text, p_from date, p_to date)
returns table (date date, impressions bigint, clicks bigint, cost numeric, sales numeric,
               orders bigint, units bigint, total_sales numeric, total_orders bigint, total_units bigint)
language sql stable
as $$
  with bp as (
    select profile_id, marketplace_id from public.amazon_profiles where brand_slug = p_brand and enabled
  ),
  ads as (
    select d.date, sum(d.impressions)::bigint as impressions, sum(d.clicks)::bigint as clicks,
           sum(d.ad_cost) as cost, sum(d.ad_sales) as sales, sum(d.ad_orders)::bigint as orders, sum(d.ad_units)::bigint as units
    from public.daily_analytics d
    join bp on bp.profile_id = d.profile_id
    where d.date between p_from and p_to
    group by d.date
  ),
  reported as (
    select min(d.date) as lo, max(d.date) as hi
    from public.daily_analytics d
    join bp on bp.profile_id = d.profile_id
  ),
  tot as (
    select s.date, sum(s.sales) as sales, sum(s.orders)::bigint as orders, sum(s.units)::bigint as units
    from public.sales_daily s
    where s.brand_slug = p_brand and s.asin = '' and s.date between p_from and p_to
      and s.marketplace_id in (select marketplace_id from bp)
    group by s.date
    having count(*) = (select count(distinct coalesce(marketplace_id, '')) from bp)
  )
  select coalesce(a.date, t.date),
         coalesce(a.impressions, 0), coalesce(a.clicks, 0), coalesce(a.cost, 0), coalesce(a.sales, 0),
         coalesce(a.orders, 0), coalesce(a.units, 0),
         t.sales, t.orders, t.units
  from ads a
  full join tot t on t.date = a.date
  where a.date is not null or t.date between (select lo from reported) and (select hi from reported)
  order by 1;
$$;

-- Total sales by hour. Empty unless every enabled marketplace of the brand has that hour.
create or replace function public.brand_sales_hourly(p_brand text, p_from date, p_to date)
returns table (date date, hour int, sales numeric, orders bigint, units bigint)
language sql stable
as $$
  with mk as (
    select distinct coalesce(marketplace_id, '') as id from public.amazon_profiles where brand_slug = p_brand and enabled
  )
  select s.date, s.hour, sum(s.sales), sum(s.orders)::bigint, sum(s.units)::bigint
  from public.sales_hourly s
  where s.brand_slug = p_brand and s.date between p_from and p_to and s.marketplace_id in (select id from mk)
  group by s.date, s.hour
  having count(*) = (select count(*) from mk)
  order by 1, 2;
$$;

-- Total sales by product, only for products read for the whole period (a product without orders returns 0).
create or replace function public.product_sales(p_brand text, p_from date, p_to date)
returns table (asin text, sales numeric, orders bigint, units bigint)
language sql stable
as $$
  with covered as (
    select y.asin
    from public.sales_sync y
    where y.brand_slug = p_brand and y.asin <> ''
      and y.marketplace_id in (select marketplace_id from public.amazon_profiles where brand_slug = p_brand and enabled)
    group by y.asin
    having bool_and(coalesce(y.from_date <= p_from and y.through_date >= p_to, false))
  )
  select c.asin, coalesce(sum(s.sales), 0), coalesce(sum(s.orders), 0)::bigint, coalesce(sum(s.units), 0)::bigint
  from covered c
  left join public.sales_daily s
    on s.brand_slug = p_brand and s.asin = c.asin and s.date between p_from and p_to
   and s.marketplace_id in (select marketplace_id from public.amazon_profiles where brand_slug = p_brand and enabled)
  group by c.asin;
$$;

grant execute on function public.brand_daily(text, date, date), public.brand_sales_hourly(text, date, date),
  public.product_sales(text, date, date) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────
-- Server only
-- ─────────────────────────────────────────────────────────────────────

-- Products to read for a brand: advertised in the last 90 days, or in Amazon's warehouses in the last 14.
create or replace function public.sales_products(p_brand text)
returns table (marketplace_id text, asin text)
language sql stable
as $$
  select distinct p.marketplace_id, d.asin
  from public.product_daily d
  join public.amazon_profiles p on p.profile_id = d.profile_id
  where p.brand_slug = p_brand and p.enabled and p.marketplace_id is not null
    and d.date >= current_date - 90 and d.asin <> ''
  union
  select l.marketplace_id, s.asin
  from public.brand_sp_links l
  join public.fba_fc_stock s on s.brand_slug = l.brand_slug
  where l.brand_slug = p_brand and s.stock_date >= current_date - 14 and coalesce(s.asin, '') <> ''
    -- An account shared by several brands lists every brand's stock, so only advertised products count there.
    and not exists (select 1 from public.brand_sp_links o where o.sp_account_id = l.sp_account_id and o.brand_slug <> l.brand_slug);
$$;

-- Replace one product's (or the account's) days in a single step, and note what is now covered.
create or replace function public.store_sales_daily(
  p_brand text, p_marketplace text, p_asin text, p_account uuid, p_from date, p_to date, p_rows jsonb)
returns void
language plpgsql
as $$
begin
  delete from public.sales_daily
  where brand_slug = p_brand and marketplace_id = p_marketplace and asin = p_asin
    and (date between p_from and p_to or sp_account_id <> p_account);

  insert into public.sales_daily (brand_slug, marketplace_id, asin, date, sp_account_id, sales, units, orders)
  select p_brand, p_marketplace, p_asin, r.date, p_account, r.sales, r.units, r.orders
  from jsonb_to_recordset(p_rows) as r(date date, sales numeric, units int, orders int)
  where r.date between p_from and p_to;

  insert into public.sales_sync as y (brand_slug, marketplace_id, asin, sp_account_id, from_date, through_date, problem, tried_at)
  values (p_brand, p_marketplace, p_asin, p_account, p_from, p_to, null, now())
  on conflict (brand_slug, marketplace_id, asin) do update set
    from_date = case when y.sp_account_id = p_account then least(y.from_date, p_from) else p_from end,
    through_date = p_to, sp_account_id = p_account, problem = null, tried_at = now();
end;
$$;

create or replace function public.store_sales_hourly(p_brand text, p_marketplace text, p_account uuid, p_from date, p_rows jsonb)
returns void
language plpgsql
as $$
begin
  delete from public.sales_hourly
  where brand_slug = p_brand and marketplace_id = p_marketplace
    and (date >= p_from or date < p_from - 30 or sp_account_id <> p_account);

  insert into public.sales_hourly (brand_slug, marketplace_id, date, hour, sp_account_id, sales, units, orders)
  select p_brand, p_marketplace, r.date, r.hour, p_account, r.sales, r.units, r.orders
  from jsonb_to_recordset(p_rows) as r(date date, hour int, sales numeric, units int, orders int)
  where r.date >= p_from;
end;
$$;

revoke all on function public.sales_products(text),
  public.store_sales_daily(text, text, text, uuid, date, date, jsonb),
  public.store_sales_hourly(text, text, uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.sales_products(text),
  public.store_sales_daily(text, text, text, uuid, date, date, jsonb),
  public.store_sales_hourly(text, text, uuid, date, jsonb) to service_role;

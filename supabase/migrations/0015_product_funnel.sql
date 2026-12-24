-- AmzCentric OS — product-level Amazon funnel (ads vs organic).
--   asin_traffic_daily     sessions, page views, units and sales per child ASIN per day
--                          (SP-API Sales & Traffic report, one report per day)
--   search_catalog_weekly  + cart_adds: the "added to cart" step of the Brand Analytics search funnel
-- Read: people who can see the brand. Writes go through the server (service role).
-- Run once in the Supabase SQL editor, after 0012. Safe to re-run.

create table if not exists public.asin_traffic_daily (
  brand_slug        text not null references public.brands(slug) on delete cascade,
  date              date not null,
  asin              text not null,
  parent_asin       text,
  sessions          int not null default 0,
  page_views        int not null default 0,
  units_ordered     int not null default 0,
  total_order_items int not null default 0,
  ordered_sales     numeric(14, 2) not null default 0,
  buy_box_pct       numeric(6, 2),
  primary key (brand_slug, date, asin)
);
create index if not exists asin_traffic_daily_date_idx on public.asin_traffic_daily (brand_slug, date);

alter table public.search_catalog_weekly add column if not exists cart_adds jsonb;

alter table public.asin_traffic_daily enable row level security;
drop policy if exists rbac_read on public.asin_traffic_daily;
create policy rbac_read on public.asin_traffic_daily for select to authenticated
  using (brand_slug = any ((select public.my_brands())::text[]));

-- AmzCentric OS — Seller Central (Selling Partner API) connection and Regional stock & Prime health.
--   sp_accounts          a connected seller account (refresh token encrypted, like amazon_accounts)
--   sp_oauth_states      one-time state for the Seller Central authorization flow
--   brand_sp_links       which seller account + marketplace each brand's stock comes from
--   sp_report_jobs       queued SP-API reports (requested, polled, processed)
--   fba_fc_stock         daily stock per SKU per fulfillment center (inventory ledger, by FC)
--   fba_reserved         reserved units per SKU (latest snapshot per day)
--   fba_shipments_state  units shipped per day × SKU × ship-to state × shipping FC (no customer data)
--   search_catalog_weekly  weekly search funnel per ASIN split by shipping speed (Brand Analytics)
--   fc_regions           admin overrides for a fulfillment center's state / region
--   zip_checks           the team's spot checks of the delivery promise from a zip code
-- Read: people who can see the brand. Accounts and the job queue: admins. Writes go through the server.
-- Run once in the Supabase SQL editor, after 0011. Safe to re-run.

create table if not exists public.sp_accounts (
  id                 uuid primary key default gen_random_uuid(),
  selling_partner_id text not null unique,
  name               text not null,
  region             text not null check (region in ('NA', 'EU', 'FE')),
  refresh_token      text not null,             -- AES-256-GCM ciphertext
  connected_by       uuid references auth.users(id) on delete set null,
  last_error         text,
  created_at         timestamptz not null default now()
);

create table if not exists public.sp_oauth_states (
  state      text primary key,
  user_id    uuid references auth.users(id) on delete cascade,
  region     text not null check (region in ('NA', 'EU', 'FE')),
  expires_at timestamptz not null
);

create table if not exists public.brand_sp_links (
  brand_slug     text primary key references public.brands(slug) on delete cascade,
  sp_account_id  uuid not null references public.sp_accounts(id) on delete cascade,
  marketplace_id text not null default 'ATVPDKIKX0DER',
  updated_at     timestamptz not null default now()
);

create table if not exists public.sp_report_jobs (
  id            uuid primary key default gen_random_uuid(),
  brand_slug    text not null references public.brands(slug) on delete cascade,
  report_type   text not null,
  data_start    date,
  data_end      date,
  report_id     text,
  document_id   text,
  status        text not null default 'requested' check (status in ('requested', 'processing', 'done', 'failed', 'empty')),
  rows_saved    int,
  error         text,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz
);
create index if not exists sp_report_jobs_open_idx on public.sp_report_jobs (status, created_at) where status in ('requested', 'processing');
create index if not exists sp_report_jobs_brand_idx on public.sp_report_jobs (brand_slug, report_type, created_at desc);

create table if not exists public.fba_fc_stock (
  brand_slug   text not null references public.brands(slug) on delete cascade,
  stock_date   date not null,
  msku         text not null,
  asin         text,
  fnsku        text,
  fc           text not null,
  disposition  text not null,
  ending       int not null default 0,
  in_transit   int not null default 0,
  receipts     int not null default 0,
  shipments    int not null default 0,
  primary key (brand_slug, stock_date, msku, fc, disposition)
);

create table if not exists public.fba_reserved (
  brand_slug      text not null references public.brands(slug) on delete cascade,
  snapshot_date   date not null,
  msku            text not null,
  asin            text,
  reserved        int not null default 0,
  customer_orders int not null default 0,
  fc_processing   int not null default 0,
  fc_transfers    int not null default 0,
  staging         int not null default 0,
  primary key (brand_slug, snapshot_date, msku)
);

create table if not exists public.fba_shipments_state (
  brand_slug text not null references public.brands(slug) on delete cascade,
  ship_date  date not null,
  msku       text not null,
  ship_state text not null,
  fc         text not null default '',
  units      int not null default 0,
  primary key (brand_slug, ship_date, msku, ship_state, fc)
);

create table if not exists public.search_catalog_weekly (
  brand_slug  text not null references public.brands(slug) on delete cascade,
  week_start  date not null,
  asin        text not null,
  impressions jsonb not null,   -- {total, sameDay, oneDay, twoDay}
  clicks      jsonb not null,
  purchases   jsonb not null,
  sales       numeric(14, 2) not null default 0,
  primary key (brand_slug, week_start, asin)
);

create table if not exists public.fc_regions (
  fc     text primary key,
  state  text,
  region text check (region in ('Pacific', 'Mountain', 'Central', 'Midwest', 'Southeast', 'Northeast')),
  note   text
);

create table if not exists public.zip_checks (
  id            uuid primary key default gen_random_uuid(),
  brand_slug    text not null references public.brands(slug) on delete cascade,
  asin          text not null,
  zip           text not null check (zip ~ '^[0-9]{5}$'),
  checked_on    date not null,
  delivery_days int check (delivery_days between 0 and 60),
  prime         boolean,
  note          text,
  author_email  text,
  created_at    timestamptz not null default now()
);
create index if not exists zip_checks_brand_idx on public.zip_checks (brand_slug, checked_on desc);

-- ─────────────────────────────────────────────────────────────────────
-- RLS
-- ─────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['sp_accounts', 'sp_oauth_states', 'brand_sp_links', 'sp_report_jobs', 'fba_fc_stock', 'fba_reserved',
                           'fba_shipments_state', 'search_catalog_weekly', 'fc_regions', 'zip_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
  end loop;

  foreach t in array array['brand_sp_links', 'fba_fc_stock', 'fba_reserved', 'fba_shipments_state', 'search_catalog_weekly', 'zip_checks'] loop
    execute format(
      'create policy rbac_read on public.%I for select to authenticated using (brand_slug = any ((select public.my_brands())::text[]))', t);
  end loop;

  foreach t in array array['sp_accounts', 'sp_report_jobs'] loop
    execute format('create policy rbac_read on public.%I for select to authenticated using ((select public.is_admin()))', t);
  end loop;
  -- sp_oauth_states: no read policy (server only).
end $$;

create policy rbac_read on public.fc_regions for select to authenticated using ((select public.is_team_member()));

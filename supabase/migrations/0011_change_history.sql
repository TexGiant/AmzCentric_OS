-- AmzCentric OS — Change history: every change made in Amazon Ads (Sponsored Products and
-- Sponsored Brands), pulled from the Ads API change history every 2 hours, so the team can
-- log each one in the Action Log (or mark it "not needed" with a reason).
--   ad_changes       one row per change (bid, budget, status, placement, strategy, name, dates)
--   ad_change_sync   per profile: when tracking started, how far it has synced, last error
-- Read: people who can see the brand (via its profile). Writes go through the server.
-- Run once in the Supabase SQL editor, after 0010. Safe to re-run.

create table if not exists public.ad_changes (
  id             text primary key,
  profile_id     text not null references public.amazon_profiles(profile_id) on delete cascade,
  changed_at     timestamptz not null,
  change_date    date not null,               -- in the profile's timezone
  entity_type    text not null,
  entity_id      text not null,
  campaign_id    text,
  ad_group_id    text,
  change_type    text not null,
  previous_value text,
  new_value      text,
  metadata       jsonb not null default '{}'::jsonb,
  action_id      uuid references public.action_log(id) on delete set null,
  skip_reason    text check (skip_reason in ('automation', 'correction', 'test', 'other')),
  skip_note      text,
  handled_by     text,
  handled_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists ad_changes_profile_idx on public.ad_changes (profile_id, changed_at desc);
create index if not exists ad_changes_action_idx on public.ad_changes (action_id) where action_id is not null;

create table if not exists public.ad_change_sync (
  profile_id      text primary key references public.amazon_profiles(profile_id) on delete cascade,
  tracking_since  timestamptz not null default now(),
  synced_through  timestamptz,
  last_run_at     timestamptz,
  last_error      text
);

alter table public.ad_changes enable row level security;
alter table public.ad_change_sync enable row level security;
drop policy if exists rbac_read on public.ad_changes;
create policy rbac_read on public.ad_changes for select to authenticated
  using (profile_id = any ((select public.my_profiles())::text[]));
drop policy if exists rbac_read on public.ad_change_sync;
create policy rbac_read on public.ad_change_sync for select to authenticated
  using (profile_id = any ((select public.my_profiles())::text[]));

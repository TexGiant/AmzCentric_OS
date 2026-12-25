-- AmzCentric OS — product names and pictures.
--   product_info        title and main image per ASIN and advertising profile (one profile = one marketplace),
--                       from the Amazon Ads API's product metadata, so no Seller Central connection is needed
--   product_info_todo   which products still need looking up (server only)
-- Read: people who can see the profile's brand. Writes go through the server (service role).
-- Run once in the Supabase SQL editor. Safe to re-run.

create table if not exists public.product_info (
  profile_id text not null references public.amazon_profiles(profile_id) on delete cascade,
  asin       text not null,
  title      text,          -- null = Amazon returned nothing for this ASIN
  image_url  text,
  checked_at timestamptz not null default now(),
  primary key (profile_id, asin)
);

alter table public.product_info enable row level security;
drop policy if exists rbac_read on public.product_info;
create policy rbac_read on public.product_info for select to authenticated
  using (profile_id = any ((select public.my_profiles())::text[]));

-- Products seen in the last 95 days that were never looked up, or not for 30 days (7 when Amazon had no title).
-- asin_traffic_daily comes from migration 0015, so it's only read when it exists.
create or replace function public.product_info_todo(p_limit int default 500)
returns table (profile_id text, asin text)
language plpgsql stable set search_path = public
as $$
declare seen text := 'select pd.profile_id, pd.asin from public.product_daily pd where pd.date > current_date - 95';
begin
  if to_regclass('public.asin_traffic_daily') is not null then
    seen := seen || ' union select p.profile_id, t.asin from public.asin_traffic_daily t
                      join public.amazon_profiles p on p.brand_slug = t.brand_slug where t.date > current_date - 95';
  end if;
  return query execute format(
    'select s.profile_id, s.asin
       from (%s) s
       join public.amazon_profiles p on p.profile_id = s.profile_id and p.enabled
       left join public.product_info i on i.profile_id = s.profile_id and i.asin = s.asin
      where s.asin ~ ''^[A-Z0-9]{10}$''
        and (i.asin is null or i.checked_at < now() - case when i.title is null then interval ''7 days'' else interval ''30 days'' end)
      group by s.profile_id, s.asin, i.checked_at
      order by i.checked_at nulls first, s.profile_id, s.asin
      limit $1', seen) using p_limit;
end $$;

revoke all on function public.product_info_todo(int) from public, anon, authenticated;
grant execute on function public.product_info_todo(int) to service_role;

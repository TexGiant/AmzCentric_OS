-- AmzCentric OS — Hourly page timeouts ("hourly_summary: canceling statement due to statement timeout").
--
-- hourly_summary read every brand's Marketing Stream rows for 3 UTC days (to cover any
-- timezone) and joined each raw row (one per target per hour) before adding them up. At
-- ~100k stream rows a day that is ~300k rows per call, which crosses Supabase's 8-second
-- limit on a busy instance. Now it:
--   1. reads only the brand's own day: midnight to midnight in its profiles' timezone;
--   2. keeps only the brand's rows (its campaigns, or its advertiser for campaigns not
--      synced yet) and adds them up per campaign and hour before joining, so the joins
--      see a few thousand rows instead of every brand's raw rows;
--   3. learns advertiser → profile with one indexed lookup per campaign;
--   4. skips JIT compilation, which cost more than the query itself (the planner
--      overestimates rows and compiles ~200 functions on every call).
-- Same results as before (same attribution: known campaign → advertiser learned from the
-- brand's campaigns → profile account id). Run once in the Supabase SQL editor, after 0009.
-- Safe to re-run.

create index if not exists stream_traffic_window_idx on public.stream_traffic (time_window_start);
create index if not exists stream_conversion_window_idx on public.stream_conversion (time_window_start);

create or replace function public.hourly_summary(p_brand text, p_day date)
returns table (hour int, impressions bigint, clicks bigint, cost numeric, sales numeric, orders bigint)
language sql stable security definer set search_path = public set jit = off
as $$
  with bp as (
    select profile_id, timezone, account_info_id
    from public.amazon_profiles
    where brand_slug = p_brand and enabled and public.can_see_brand(p_brand)
  ),
  -- The brand's day, midnight to midnight in its profiles' timezone(s).
  win as (
    select min(p_day::timestamp at time zone timezone) as lo,
           max((p_day + 1)::timestamp at time zone timezone) as hi
    from bp
  ),
  known as (
    select c.campaign_id, c.profile_id
    from public.campaigns c
    join bp on bp.profile_id = c.profile_id
  ),
  -- Advertiser → profile, learned from the brand's known campaigns (covers campaigns created
  -- since the last daily sync). One indexed lookup per campaign.
  learned as (
    select distinct on (x.advertiser_id, x.marketplace_id) x.advertiser_id, x.marketplace_id, k.profile_id
    from known k
    cross join win
    cross join lateral (
      select st.advertiser_id, st.marketplace_id
      from public.stream_traffic st
      where st.campaign_id = k.campaign_id
        and st.time_window_start >= win.lo and st.time_window_start < win.hi
        and st.advertiser_id is not null
      limit 1
    ) x
    order by x.advertiser_id, x.marketplace_id
  ),
  -- Only this brand's rows (its campaigns, or its advertisers for campaigns not synced yet),
  -- added up per campaign and hour: stream rows are per target per hour.
  tw as materialized (
    select st.time_window_start, st.campaign_id, st.advertiser_id, st.marketplace_id,
           sum(st.impressions) as impressions, sum(st.clicks) as clicks, sum(st.cost) as cost
    from public.stream_traffic st, win
    where st.time_window_start >= win.lo and st.time_window_start < win.hi
      and (st.campaign_id in (select campaign_id from known)
           or st.advertiser_id in (select advertiser_id from learned)
           or st.advertiser_id in (select account_info_id from bp))
    group by 1, 2, 3, 4
  ),
  cw as materialized (
    select sc.time_window_start, sc.campaign_id, sc.advertiser_id, sc.marketplace_id,
           sum(sc.sales) as sales, sum(sc.orders) as orders
    from public.stream_conversion sc, win
    where sc.time_window_start >= win.lo and sc.time_window_start < win.hi
      and (sc.campaign_id in (select campaign_id from known)
           or sc.advertiser_id in (select advertiser_id from learned)
           or sc.advertiser_id in (select account_info_id from bp))
    group by 1, 2, 3, 4
  ),
  t_rows as (
    select r.time_window_start, r.impressions, r.clicks, r.cost,
           coalesce(k.profile_id, l.profile_id, a.profile_id) as profile_id
    from tw r
    left join known k on k.campaign_id = r.campaign_id
    left join learned l on k.campaign_id is null
                       and l.advertiser_id = r.advertiser_id
                       and l.marketplace_id is not distinct from r.marketplace_id
    left join bp a on k.campaign_id is null and l.profile_id is null and a.account_info_id = r.advertiser_id
  ),
  c_rows as (
    select r.time_window_start, r.sales, r.orders,
           coalesce(k.profile_id, l.profile_id, a.profile_id) as profile_id
    from cw r
    left join known k on k.campaign_id = r.campaign_id
    left join learned l on k.campaign_id is null
                       and l.advertiser_id = r.advertiser_id
                       and l.marketplace_id is not distinct from r.marketplace_id
    left join bp a on k.campaign_id is null and l.profile_id is null and a.account_info_id = r.advertiser_id
  ),
  t as (
    select extract(hour from (r.time_window_start at time zone bp.timezone))::int as hour,
           sum(r.impressions) as impressions, sum(r.clicks) as clicks, sum(r.cost) as cost
    from t_rows r join bp on bp.profile_id = r.profile_id
    where (r.time_window_start at time zone bp.timezone)::date = p_day
    group by 1
  ),
  c as (
    select extract(hour from (r.time_window_start at time zone bp.timezone))::int as hour,
           sum(r.sales) as sales, sum(r.orders) as orders
    from c_rows r join bp on bp.profile_id = r.profile_id
    where (r.time_window_start at time zone bp.timezone)::date = p_day
    group by 1
  )
  select h.hour,
         coalesce(t.impressions, 0)::bigint, coalesce(t.clicks, 0)::bigint,
         coalesce(t.cost, 0), coalesce(c.sales, 0), coalesce(c.orders, 0)::bigint
  from generate_series(0, 23) as h(hour)
  left join t on t.hour = h.hour
  left join c on c.hour = h.hour
  order by h.hour;
$$;
grant execute on function public.hourly_summary(text, date) to authenticated, service_role;

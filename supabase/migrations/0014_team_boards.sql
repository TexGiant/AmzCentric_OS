-- AmzCentric OS — team boards: one board per manager (a brand manager and the people whose
-- "Reports to" is them), with a group chat, the team's recurring meeting link, and pasted
-- meeting transcripts that Claude turns into tasks.
--   team_messages          the board's chat (people, plus the app's meeting reminders and
--                          meeting summaries)
--   team_meeting_schedules one recurring meeting per board: link, daily or weekly, time
--   team_transcripts       pasted meeting transcripts and what Claude made of them
-- Also lets notifications point at a board (link) and adds two kinds: team_mention, team_meeting.
-- Board = the manager's user_id. Members: the manager, their direct reports, and admins.
-- Reads: members only. Writes go through the server, which checks the same rule.
-- Run once in the Supabase SQL editor, after 0013. Safe to re-run.

create table if not exists public.team_messages (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references public.app_users(user_id) on delete cascade,
  author_email text,
  kind         text not null default 'message' check (kind in ('message', 'meeting', 'summary', 'system')),
  body         text not null check (char_length(body) between 1 and 8000),
  mentions     text[] not null default '{}',
  meta         jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists team_messages_team_idx on public.team_messages (team_id, created_at desc);

create table if not exists public.team_meeting_schedules (
  team_id          uuid primary key references public.app_users(user_id) on delete cascade,
  title            text not null default 'Team meeting',
  link             text not null check (link ~* '^https://'),
  frequency        text not null check (frequency in ('daily', 'weekly')),
  weekday          smallint check (weekday between 0 and 6),
  time_local       text not null check (time_local ~ '^[0-2][0-9]:[0-5][0-9]$'),
  timezone         text not null,
  duration_min     integer not null default 60 check (duration_min between 15 and 480),
  remind_min       integer not null default 30 check (remind_min between 5 and 240),
  enabled          boolean not null default true,
  last_reminded_on date,
  updated_by       text,
  updated_at       timestamptz not null default now()
);

create table if not exists public.team_transcripts (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid not null references public.app_users(user_id) on delete cascade,
  title        text not null,
  meeting_date date not null,
  notes        text not null,
  status       text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed', 'skipped')),
  summary      text,
  task_ids     uuid[] not null default '{}',
  error        text,
  created_by   text,
  created_at   timestamptz not null default now(),
  analyzed_at  timestamptz
);
create index if not exists team_transcripts_team_idx on public.team_transcripts (team_id, created_at desc);

alter table public.notifications add column if not exists link text;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('assigned', 'comment', 'mention', 'done', 'reopened', 'team_mention', 'team_meeting'));

-- Is the caller on this board? The manager, their direct reports, or an admin.
create or replace function public.on_team(p_team uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_admin()
    or auth.uid() = p_team
    or exists (select 1 from public.app_users where user_id = auth.uid() and reports_to = p_team);
$$;

do $$
declare t text;
begin
  foreach t in array array['team_messages', 'team_meeting_schedules', 'team_transcripts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
    execute format('create policy rbac_read on public.%I for select to authenticated using (public.on_team(team_id))', t);
  end loop;
end $$;

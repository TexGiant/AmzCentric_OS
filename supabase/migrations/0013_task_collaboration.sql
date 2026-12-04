-- AmzCentric OS — task collaboration: comments, activity, notifications and email preferences.
--   task_comments       a conversation on each task (with @mentions)
--   task_events         activity: created, assigned, status, due date, priority, edited
--   notifications       per person: assigned / comment / mention / done / reopened; read state;
--                       whether the email went out
--   notification_prefs  per person: instant emails on/off, morning digest on/off
-- Comments and activity are visible to whoever can see the task (the tasks RLS policy applies
-- inside the check). Notifications and preferences: only your own. Writes go through the server.
-- Run once in the Supabase SQL editor, after 0012. Safe to re-run.

create table if not exists public.task_comments (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references public.tasks(id) on delete cascade,
  author_email text not null,
  body         text not null check (char_length(body) between 1 and 5000),
  mentions     text[] not null default '{}',
  created_at   timestamptz not null default now(),
  edited_at    timestamptz
);
create index if not exists task_comments_task_idx on public.task_comments (task_id, created_at);

create table if not exists public.task_events (
  id          bigint generated always as identity primary key,
  task_id     uuid not null references public.tasks(id) on delete cascade,
  actor_email text,
  kind        text not null check (kind in ('created', 'assigned', 'status', 'due', 'priority', 'edited')),
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists task_events_task_idx on public.task_events (task_id, created_at);

create table if not exists public.notifications (
  id              uuid primary key default gen_random_uuid(),
  recipient_email text not null,
  kind            text not null check (kind in ('assigned', 'comment', 'mention', 'done', 'reopened')),
  task_id         uuid references public.tasks(id) on delete cascade,
  brand_slug      text,
  actor_email     text,
  title           text not null,
  body            text,
  created_at      timestamptz not null default now(),
  read_at         timestamptz,
  email_status    text not null default 'pending' check (email_status in ('pending', 'sent', 'skipped', 'failed')),
  email_error     text,
  emailed_at      timestamptz
);
create index if not exists notifications_recipient_idx on public.notifications (recipient_email, created_at desc);
create index if not exists notifications_email_idx on public.notifications (created_at) where email_status in ('pending', 'failed');

create table if not exists public.notification_prefs (
  email           text primary key,
  instant_email   boolean not null default true,
  daily_digest    boolean not null default true,
  last_digest_on  date,
  updated_at      timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['task_comments', 'task_events', 'notifications', 'notification_prefs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists rbac_read on public.%I', t);
  end loop;
end $$;

-- The subquery on tasks runs under the tasks policy, so this is "can see the task".
create policy rbac_read on public.task_comments for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy rbac_read on public.task_events for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy rbac_read on public.notifications for select to authenticated
  using (lower(recipient_email) = (select public.my_email()));
create policy rbac_read on public.notification_prefs for select to authenticated
  using (lower(email) = (select public.my_email()));

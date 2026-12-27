-- Phase 8: the inbox as a shared workspace. Adds columns only; nothing is deleted or rewritten by hand.
-- Run it before the code that goes with it. Without it the inbox still opens, but the
-- "unread", "important" and "mine" filters are empty and assigning says it isn't ready.

-- Who in the team takes care of it. No foreign key: someone who left just shows as a former member.
alter table conversations add column if not exists assigned_to uuid;

-- Up to when the team has read it. What is there today counts as read; the default is then taken away.
alter table conversations add column if not exists read_at timestamptz default now();
alter table conversations alter column read_at drop default;

-- Worked out by the database, so that no code path can forget to update them.
alter table conversations add column if not exists unread boolean
  generated always as (last_inbound_at is not null and (read_at is null or last_inbound_at > read_at)) stored;

-- 2: a complaint, a job request, a hostile person, or a reply nobody knows arrived. 1: money or a promise, or a private message.
alter table conversations add column if not exists priority smallint
  generated always as (
    case
      when coalesce(category in ('complaint', 'job_request'), false)
        or coalesce(classification ->> 'isHostile' = 'true', false)
        or coalesce(decision_reason = 'send: outcome unknown', false) then 2
      when coalesce(classification ->> 'mentionsMoneyOrPromise' = 'true', false) or kind = 'message' then 1
      else 0
    end
  ) stored;

create index if not exists conversations_unread_idx on conversations (workspace_id, last_message_at desc) where unread;
create index if not exists conversations_priority_idx on conversations (workspace_id, last_message_at desc) where priority = 2;
create index if not exists conversations_assigned_idx on conversations (workspace_id, assigned_to, last_message_at desc) where assigned_to is not null;

notify pgrst, 'reload schema';

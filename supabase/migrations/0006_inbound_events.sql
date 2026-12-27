-- Skedix Agent, phase 2: the event log.
--
-- Additive only: one new table, nothing existing is changed, so the version that is live
-- today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the new code stores nothing: Meta is asked to deliver again, and the sync
-- waits where it is. Nothing is lost, but nothing is answered either.)

-- One row per comment or private message a platform told us about, whoever told us first.
--   status: received   -> written down, not in the inbox yet
--           processing -> in the inbox; the agent is on it
--           processed  -> handled; `result` says how it ended (or that it joined the queue)
--           failed     -> see error, error_kind and retryable
--           rejected   -> not a valid event; never processed
create table if not exists inbound_events (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  channel_id       uuid not null references channels(id) on delete cascade,
  platform         text not null,
  type             text not null check (type in ('comment','message')),
  external_id      text,                                             -- the platform's id; missing only on rejected events
  source           text not null check (source in ('webhook','sync','import')),
  status           text not null default 'received' check (status in ('received','processing','processed','failed','rejected')),
  result           text,
  event            jsonb,                                            -- the normalized event (modules/events/event.ts)
  raw              jsonb,                                            -- what the platform sent, for tracing
  conversation_id  uuid references conversations(id) on delete set null,
  message_id       uuid references messages(id) on delete set null,
  attempts         integer not null default 1,
  claimed_until    timestamptz,                                      -- one run holds it; past and not cleared = the run was cut off
  next_attempt_at  timestamptz not null default now(),
  error            text,
  error_kind       text,
  retryable        boolean not null default true,
  occurred_at      timestamptz,
  processed_at     timestamptz,
  created_at       timestamptz not null default now(),
  constraint inbound_events_complete check (status = 'rejected' or (external_id is not null and event is not null))
);
-- The same event is taken once, however many times and ways it arrives.
create unique index if not exists inbound_events_key_idx on inbound_events (channel_id, type, external_id) where external_id is not null;
create index if not exists inbound_events_open_idx on inbound_events (channel_id, status, next_attempt_at) where status in ('received','processing','failed');
create index if not exists inbound_events_message_idx on inbound_events (message_id) where message_id is not null;
create index if not exists inbound_events_conversation_idx on inbound_events (conversation_id) where conversation_id is not null;
create index if not exists inbound_events_created_idx on inbound_events (created_at);
create index if not exists inbound_events_workspace_idx on inbound_events (workspace_id, status, created_at);
alter table inbound_events enable row level security;
grant select, insert, update, delete on inbound_events to service_role;

notify pgrst, 'reload schema';

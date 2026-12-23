-- Skedix Agent, phase 0: safe sending and recoverable processing.
--
-- Additive only: no existing row, column or constraint is changed or removed, so the
-- version that is live today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the new code refuses to send; it never sends unprotected.)

-- 1) Every reply is written here before Meta is called.
--    idempotency_key: one row, so at most one reply in progress or sent, per intent.
--    status: sending  -> claimed, the request may be on its way to Meta
--            sent     -> Meta confirmed it, or it was found on the platform afterwards
--            failed   -> it certainly was not posted; the same row may be claimed again
--            unknown  -> we can't tell; never sent again until someone or something settles it
create table if not exists outbound_actions (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  channel_id       uuid not null references channels(id) on delete cascade,
  conversation_id  uuid not null references conversations(id) on delete cascade,
  message_id       uuid references messages(id) on delete set null,  -- the message it answers
  draft_id         uuid references drafts(id) on delete set null,
  kind             text not null check (kind in ('auto_reply','quick_reply','owner_reply')),
  idempotency_key  text not null,
  text             text not null,
  target_id        text not null,                                    -- comment id or person id on the platform
  status           text not null default 'sending' check (status in ('sending','sent','failed','unknown')),
  attempts         integer not null default 1,
  actor_user_id    uuid,                                             -- who approved it; null for automatic replies
  resolved_by      uuid,                                             -- who settled an unknown outcome by hand
  external_id      text,
  error            text,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  finalized_at     timestamptz,                                      -- inbox, draft and log all updated
  created_at       timestamptz not null default now()
);
create unique index if not exists outbound_actions_key_idx on outbound_actions (idempotency_key);
-- One unsettled reply per conversation, whoever or whatever started it.
create unique index if not exists outbound_actions_open_idx on outbound_actions (conversation_id) where status in ('sending','unknown');
drop index if exists outbound_actions_recovery_idx; -- an earlier draft of this file had a narrower one
create index if not exists outbound_actions_recovery_idx on outbound_actions (channel_id, status, started_at);
-- For lookups by conversation, and so that deleting conversations, messages or drafts stays fast.
create index if not exists outbound_actions_conversation_idx on outbound_actions (conversation_id, finished_at);
create index if not exists outbound_actions_message_idx on outbound_actions (message_id) where message_id is not null;
create index if not exists outbound_actions_draft_idx on outbound_actions (draft_id) where draft_id is not null;
alter table outbound_actions enable row level security;
grant select, insert, update on outbound_actions to service_role;

-- 2) A lease on each inbound message while the agent works on it.
--    Expired and not cleared = the run was cut off.
alter table messages add column if not exists processing_until timestamptz;
alter table messages add column if not exists processing_attempts integer not null default 0;

-- 3) The sync checks which comments are already stored on every run.
create index if not exists messages_workspace_external_idx on messages (workspace_id, external_id) where external_id is not null;

-- 4) When there are more new comments than one sync can read, it notes where it stopped
--    here and goes on from there next time. sync_rev lets one of two overlapping runs save.
alter table channels add column if not exists sync_gaps jsonb not null default '[]'::jsonb;
alter table channels add column if not exists sync_rev integer not null default 0;

-- 5) Stores an inbound message and marks its conversation as waiting, together or not at all.
--    Returns the new message, or no rows when it was stored before.
create or replace function record_inbound_message(
  p_conversation uuid, p_external_id text, p_text text, p_author text, p_created_at timestamptz, p_reason text default null
) returns setof messages
language plpgsql
set search_path = public
as $$
declare
  m messages;
begin
  insert into messages (conversation_id, workspace_id, direction, sent_by, external_id, text, author_name, created_at)
  select c.id, c.workspace_id, 'in', 'contact', p_external_id, p_text, p_author, p_created_at
  from conversations c where c.id = p_conversation
  on conflict (conversation_id, external_id) where external_id is not null do nothing
  returning * into m;
  if m.id is null then return; end if;

  update conversations set
    status = 'new',
    error = null,
    decision_reason = p_reason,
    last_message_text = case when last_inbound_at is null or last_inbound_at <= p_created_at then p_text else last_message_text end,
    last_message_at = greatest(last_message_at, p_created_at),
    last_inbound_at = greatest(last_inbound_at, p_created_at)
  where id = p_conversation;
  return next m;
end;
$$;
revoke all on function record_inbound_message(uuid, text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function record_inbound_message(uuid, text, text, text, timestamptz, text) to service_role;

-- Makes the new table and function visible to the API at once.
notify pgrst, 'reload schema';

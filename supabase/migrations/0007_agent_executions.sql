-- Skedix Agent, phase 3: a record of every agent run.
--
-- Additive only: one new table, nothing existing is changed, so the version that is live
-- today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the agent still writes drafts, but sends nothing by itself: an action that
-- can't be recorded is left to the owner.)

create table if not exists agent_executions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  conversation_id   uuid not null references conversations(id) on delete cascade,
  message_id        uuid references messages(id) on delete set null,
  task              text not null,                         -- what it was asked to do, e.g. answer_message
  status            text not null default 'running' check (status in
                      ('running','completed','awaiting_approval','escalated','yielded','uncertain',
                       'failed','timed_out','limit_reached','cancelled','interrupted')),
  stage             text not null default 'received',      -- where it is (or was when it ended)
  outcome           text,                                  -- the short result the inbox and event log use
  reason            text,
  steps             jsonb not null default '[]'::jsonb,    -- what it did, in order; never the texts themselves
  model_calls       integer not null default 0,
  input_tokens      integer not null default 0,
  output_tokens     integer not null default 0,
  error             text,
  error_kind        text,
  cancel_requested  boolean not null default false,
  finished_at       timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists agent_executions_conversation_idx on agent_executions (conversation_id, created_at desc);
create index if not exists agent_executions_message_idx on agent_executions (message_id) where message_id is not null;
create index if not exists agent_executions_workspace_idx on agent_executions (workspace_id, status, created_at desc);
create index if not exists agent_executions_running_idx on agent_executions (created_at) where status = 'running';
create index if not exists agent_executions_created_idx on agent_executions (created_at);
alter table agent_executions enable row level security;
grant select, insert, update, delete on agent_executions to service_role;

notify pgrst, 'reload schema';

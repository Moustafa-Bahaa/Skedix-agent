-- Skedix Agent, phase 4: a record of every tool call.
--
-- Additive only: one new table, nothing existing is changed, so the version that is live
-- today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the agent still writes drafts, but sends nothing by itself: a reply that
-- can't be recorded is left to the owner.)

create table if not exists tool_executions (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  conversation_id     uuid references conversations(id) on delete cascade,
  agent_execution_id  uuid references agent_executions(id) on delete set null, -- null: not called by an agent run
  tool                text not null,                    -- the name that was asked for, even if there is no such tool
  risk                text check (risk in ('low','medium','high')),
  status              text not null default 'running' check (status in ('running','succeeded','refused','failed','interrupted')),
  stage               text not null,                    -- how far it got: lookup, input, permission, policy, approval, execution, result
  error_code          text,
  error               text,
  detail              text,                             -- short and safe; never what people wrote, or the reply
  ms                  integer,
  finished_at         timestamptz,
  created_at          timestamptz not null default now()
);
create index if not exists tool_executions_workspace_idx on tool_executions (workspace_id, tool, created_at desc);
create index if not exists tool_executions_conversation_idx on tool_executions (conversation_id, created_at desc);
create index if not exists tool_executions_agent_idx on tool_executions (agent_execution_id) where agent_execution_id is not null;
create index if not exists tool_executions_running_idx on tool_executions (created_at) where status = 'running';
create index if not exists tool_executions_created_idx on tool_executions (created_at);
alter table tool_executions enable row level security;
grant select, insert, update, delete on tool_executions to service_role;

notify pgrst, 'reload schema';

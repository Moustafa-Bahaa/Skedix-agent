-- Skedix Agent, phase 6: workspace policy, and approvals tied to the exact action.
--
-- Additive only: one new column and one new table. Nothing existing is changed, so the
-- version that is live today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it drafts and sending from the inbox still work, but no approval is recorded.)

-- 1) The rules the owner sets (src/modules/policy/settings.ts). Empty: the defaults.
--    Whether the agent may act by itself stays in auto_reply_enabled.
alter table workspaces add column if not exists policy jsonb not null default '{}'::jsonb;

-- 2) One row per proposed action. It is executed exactly as stored, or not at all.
create table if not exists approval_requests (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references workspaces(id) on delete cascade,
  conversation_id       uuid not null references conversations(id) on delete cascade,
  message_id            uuid references messages(id) on delete set null,
  draft_id              uuid references drafts(id) on delete set null,
  agent_execution_id    uuid references agent_executions(id) on delete set null, -- null: not proposed by an agent run
  tool                  text not null,                    -- the action
  input                 jsonb not null,                   -- with exactly this
  content               text,                             -- what people will see, if anything
  fingerprint           text not null,                    -- of the action, its input and its target
  reason                text not null,
  risk                  text not null check (risk in ('low','medium','high')),
  risk_reasons          jsonb not null default '[]'::jsonb,
  permissions           text[] not null,                  -- what executing it is allowed to use
  status                text not null default 'pending' check (status in
                          ('pending','approved','rejected','expired','cancelled','executed','execution_failed')),
  expires_at            timestamptz not null,
  decided_by            uuid,                             -- who approved or rejected it
  decided_at            timestamptz,
  note                  text,                             -- why it was rejected or cancelled
  execution_started_at  timestamptz,                      -- claimed: set once, by whoever carries it out
  executed_at           timestamptz,
  error                 text,
  error_code            text,
  created_at            timestamptz not null default now()
);
-- One open request per draft, and per other action on a conversation.
create unique index if not exists approval_requests_draft_open_idx on approval_requests (draft_id) where draft_id is not null and status in ('pending','approved');
create unique index if not exists approval_requests_action_open_idx on approval_requests (conversation_id, tool) where draft_id is null and status in ('pending','approved');
create index if not exists approval_requests_workspace_idx on approval_requests (workspace_id, status, created_at desc);
create index if not exists approval_requests_conversation_idx on approval_requests (conversation_id, created_at desc);
create index if not exists approval_requests_draft_idx on approval_requests (draft_id) where draft_id is not null;
create index if not exists approval_requests_message_idx on approval_requests (message_id) where message_id is not null;
create index if not exists approval_requests_agent_idx on approval_requests (agent_execution_id) where agent_execution_id is not null;
alter table approval_requests enable row level security;
grant select, insert, update on approval_requests to service_role;

notify pgrst, 'reload schema';

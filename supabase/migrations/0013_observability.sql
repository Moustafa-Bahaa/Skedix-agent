-- Skedix Agent, phase 9: a record of every model call, and shared request limits.
--
-- Additive only: two new tables and one new function, nothing existing is changed, so the
-- version that is live today keeps working after this runs. Safe to run twice.
-- (Without it everything works as before: model calls are only in the server log, the
-- monitoring page leaves out latency and cost, and the request limits let everyone through.)

create table if not exists llm_calls (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  agent_execution_id  uuid references agent_executions(id) on delete set null, -- null: not part of an agent run
  trace_id            text not null,                    -- the same id as in the server log
  purpose             text not null,                    -- classify, draft, assist, caption, plan, report
  provider            text not null,
  model               text not null,                    -- the one that answered, or was asked when none did
  status              text not null check (status in ('ok','failed','refused','cancelled')),
  error_kind          text,                             -- never the prompt, the answer, or the error's own words
  ms                  integer not null,
  input_tokens        integer not null default 0,
  output_tokens       integer not null default 0,
  created_at          timestamptz not null default now()
);
create index if not exists llm_calls_workspace_idx on llm_calls (workspace_id, created_at desc);
create index if not exists llm_calls_execution_idx on llm_calls (agent_execution_id) where agent_execution_id is not null;
create index if not exists llm_calls_created_idx on llm_calls (created_at);
alter table llm_calls enable row level security;
grant select, insert, delete on llm_calls to service_role;

-- How often something was asked for lately. The key never holds an address or a name: a person's
-- id, a workspace's id, or a one-way code of an address.
create table if not exists rate_limits (
  key           text primary key,
  window_start  timestamptz not null default now(),
  hits          integer not null default 1
);
create index if not exists rate_limits_window_idx on rate_limits (window_start);
alter table rate_limits enable row level security;
grant select, insert, update, delete on rate_limits to service_role;

-- Counts one more, in one statement, so many servers at once can't slip past the limit.
-- Returns how many there were in this window, this one included.
create or replace function count_hit(p_key text, p_window_seconds integer) returns integer
language sql
set search_path = public
as $$
  insert into rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits;
$$;
revoke all on function count_hit(text, integer) from public, anon, authenticated;
grant execute on function count_hit(text, integer) to service_role;

notify pgrst, 'reload schema';

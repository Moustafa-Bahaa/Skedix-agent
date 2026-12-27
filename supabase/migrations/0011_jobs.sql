-- Skedix Agent, phase 7: work that must be done later, or tried again, survives in the database.
--
-- Additive only: one new table and two functions. Nothing existing is changed, so the
-- version that is live today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the sync, the weekly report and the daily retry run as before, only without jobs.)
-- It adds no schedule: jobs are worked on by the calls that already come in.

create table if not exists jobs (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  type              text not null,
  payload           jsonb not null default '{}'::jsonb,      -- ids only, never what people wrote
  priority          integer not null default 50,             -- lower goes first
  status            text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
  dedupe_key        text not null,                           -- one open job per key
  once              boolean not null default false,          -- one job per key ever, open or not
  concurrency_key   text,                                    -- one running job per key
  attempts          integer not null default 0,
  max_attempts      integer not null,
  run_at            timestamptz not null default now(),
  locked_by         uuid,                                    -- whoever is on it now
  lease_until       timestamptz,                             -- after this, whoever it was is gone
  cancel_requested  boolean not null default false,
  result            jsonb,
  error             text,
  error_kind        text,
  history           jsonb not null default '[]'::jsonb,      -- one entry per attempt
  created_at        timestamptz not null default now(),
  finished_at       timestamptz
);
create unique index if not exists jobs_open_idx on jobs (dedupe_key) where status in ('queued','running');
create unique index if not exists jobs_once_idx on jobs (dedupe_key) where once;
create unique index if not exists jobs_running_idx on jobs (concurrency_key) where status = 'running' and concurrency_key is not null;
create index if not exists jobs_due_idx on jobs (run_at) where status = 'queued';
create index if not exists jobs_lease_idx on jobs (lease_until) where status = 'running';
create index if not exists jobs_workspace_idx on jobs (workspace_id, status, created_at desc);
create index if not exists jobs_finished_idx on jobs (finished_at) where finished_at is not null;
alter table jobs enable row level security;
grant select, insert, update, delete on jobs to service_role;

-- Adds jobs. One that is known already (same key) is left out. Returns the new ones.
create or replace function enqueue_jobs(p_jobs jsonb) returns setof jobs
language sql
set search_path = public
as $$
  insert into jobs (workspace_id, type, payload, priority, dedupe_key, once, concurrency_key, max_attempts, run_at)
  select j.workspace_id, j.type, coalesce(j.payload, '{}'::jsonb), j.priority, j.dedupe_key, coalesce(j.once, false), j.concurrency_key, j.max_attempts, coalesce(j.run_at, now())
  from jsonb_to_recordset(p_jobs) as j(workspace_id uuid, type text, payload jsonb, priority integer, dedupe_key text, once boolean, concurrency_key text, max_attempts integer, run_at timestamptz)
  on conflict do nothing
  returning *;
$$;

-- Hands out up to p_limit due jobs, each to one worker only. First it takes back jobs whose
-- worker is gone. A job gains one point of priority for every minute it waits, so nothing starves.
create or replace function claim_jobs(p_worker uuid, p_limit integer, p_lease_seconds integer) returns setof jobs
language plpgsql
set search_path = public
as $$
declare
  c record;
  j jobs;
  n integer := 0;
begin
  update jobs set
    status = case when cancel_requested then 'cancelled' when attempts >= max_attempts then 'failed' else 'queued' end,
    finished_at = case when cancel_requested or attempts >= max_attempts then now() end,
    error = 'the worker was cut off', error_kind = 'interrupted', locked_by = null, lease_until = null, run_at = now(),
    history = history || jsonb_build_array(jsonb_build_object('n', attempts, 'at', now(), 'outcome', 'interrupted'))
  where id in (select id from jobs where status = 'running' and lease_until < now() for update skip locked);

  for c in
    select q.id, q.concurrency_key from jobs q
    where q.status = 'queued' and q.run_at <= now()
      and (q.concurrency_key is null or not exists (select 1 from jobs r where r.concurrency_key = q.concurrency_key and r.status = 'running'))
    order by q.priority - extract(epoch from now() - q.run_at) / 60, q.run_at
    limit 200
    for update of q skip locked
  loop
    exit when n >= p_limit;
    begin
      update jobs set status = 'running', attempts = attempts + 1, locked_by = p_worker, lease_until = now() + make_interval(secs => p_lease_seconds)
      where id = c.id and status = 'queued'
      returning * into j;
    exception when unique_violation then
      continue; -- another worker just started one with the same concurrency key
    end;
    if j.id is null then continue; end if;
    n := n + 1;
    return next j;
  end loop;
end;
$$;
revoke all on function enqueue_jobs(jsonb) from public, anon, authenticated;
revoke all on function claim_jobs(uuid, integer, integer) from public, anon, authenticated;
grant execute on function enqueue_jobs(jsonb) to service_role;
grant execute on function claim_jobs(uuid, integer, integer) to service_role;

notify pgrst, 'reload schema';

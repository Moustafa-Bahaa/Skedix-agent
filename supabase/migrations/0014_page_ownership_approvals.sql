-- Skedix Agent: who owns a page now, apart from who owns its history; and who wrote, approved
-- and sent every reply; and a record of every comment that is hidden, from before it is hidden.
--
-- Until now a page was one row, and moving it to another workspace changed the row's owner:
-- the old conversations then pointed at a row, and a token, of someone else. From here on a row
-- belongs to one workspace for good. Moving a page closes the old row (its history stays with
-- it, to be read) and opens another in the new workspace.
--
-- No message or conversation is deleted. Safe to run twice. All of it, or nothing.
-- Run it in the Supabase SQL editor BEFORE deploying the code that needs it: the version that
-- is live today keeps working after it, except that it can no longer take over a page from
-- another workspace (it gets an error instead).
-- To undo: supabase/rollback/0014_page_ownership_approvals.sql

begin;

-- 1) The page's row.
alter table channels add column if not exists released_at timestamptz;    -- when its workspace disconnected it
alter table channels add column if not exists moved_at timestamptz;       -- set: another workspace has the page now; this row and its history can only be read
alter table channels add column if not exists messages_from timestamptz;  -- after a move: private messages since then are still to be read from the platform, once

-- 2) One row per page and workspace, and one workspace at a time that has the page.
alter table channels drop constraint if exists channels_platform_external_id_key;
create unique index if not exists channels_workspace_page_idx on channels (workspace_id, platform, external_id);
create unique index if not exists channels_live_page_idx on channels (platform, external_id) where status <> 'disconnected';
create unique index if not exists channels_id_workspace_idx on channels (id, workspace_id);

-- 3) What the old way of moving left behind, if anything: such conversations get back a closed
--    row of their own workspace. (None on 27 December 2026.)
insert into channels (workspace_id, platform, external_id, page_id, name, username, status, released_at, moved_at)
select distinct v.workspace_id, h.platform, h.external_id, h.page_id, h.name, h.username, 'disconnected', now(), now()
from conversations v join channels h on h.id = v.channel_id
where h.workspace_id <> v.workspace_id
on conflict (workspace_id, platform, external_id) do nothing;

create temporary table moved_rows on commit drop as
select v.id as conversation_id, own.id as channel_id
from conversations v
join channels h on h.id = v.channel_id and h.workspace_id <> v.workspace_id
join channels own on own.workspace_id = v.workspace_id and own.platform = h.platform and own.external_id = h.external_id;

update outbound_actions o set channel_id = m.channel_id from moved_rows m where o.conversation_id = m.conversation_id;
update conversations v set
  channel_id = m.channel_id,
  status = case when v.status in ('new','pending_approval','needs_owner','error') then 'done' else v.status end,
  decision_reason = case when v.status in ('new','pending_approval','needs_owner','error') then 'the page moved to another workspace' else v.decision_reason end
from moved_rows m where v.id = m.conversation_id;
update drafts set status = 'rejected', decided_at = now() where status = 'pending' and conversation_id in (select conversation_id from moved_rows);
update approval_requests set status = 'cancelled', note = 'the page moved to another workspace'
  where status in ('pending','approved') and execution_started_at is null and conversation_id in (select conversation_id from moved_rows);

-- 4) From now on the database itself refuses a conversation on another workspace's page.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'conversations_channel_workspace_fkey') then
    alter table conversations add constraint conversations_channel_workspace_fkey
      foreign key (channel_id, workspace_id) references channels (id, workspace_id) on delete cascade;
  end if;
end $$;

-- 5) The record of every move. Server only: it names both workspaces, and neither is told about the other.
create table if not exists channel_transfers (
  id                    uuid primary key default gen_random_uuid(),
  platform              text not null,
  external_id           text not null,
  from_workspace        uuid references workspaces(id) on delete set null,
  to_workspace          uuid references workspaces(id) on delete set null,
  from_channel          uuid references channels(id) on delete set null,
  to_channel            uuid references channels(id) on delete set null,
  actor_user_id         uuid,                          -- who connected it in the new workspace
  released_at           timestamptz,                   -- when the old one let it go
  closed_conversations  integer not null default 0,    -- open in the old workspace until then
  dropped_drafts        integer not null default 0,
  created_at            timestamptz not null default now()
);
create index if not exists channel_transfers_page_idx on channel_transfers (platform, external_id, created_at desc);
create index if not exists channel_transfers_from_idx on channel_transfers (from_workspace);
create index if not exists channel_transfers_to_idx on channel_transfers (to_workspace);
create index if not exists channel_transfers_from_channel_idx on channel_transfers (from_channel);
create index if not exists channel_transfers_to_channel_idx on channel_transfers (to_channel);
alter table channel_transfers enable row level security;
-- Exactly what connect_channel needs, whatever Supabase gives new tables by default: a move is
-- written once, and only the new row's id is filled in after it. It can't be changed or deleted.
revoke all on channel_transfers from public, anon, authenticated, service_role;
grant select, insert, update (to_channel) on channel_transfers to service_role;

-- 6) Who wrote a reply, who approved it, and who carried it out (in outbound_actions that is actor_user_id, there already).
--    Empty for what the agent wrote, what the owner's rules sent, and everything from before.
alter table approval_requests add column if not exists created_by uuid;
alter table approval_requests add column if not exists executed_by uuid;
alter table outbound_actions add column if not exists created_by uuid;
alter table outbound_actions add column if not exists approved_by uuid;

-- 7) What was done to a comment on the platform. The row is there before the platform is asked
--    ("pending"), and says how that ended. One row per attempt: a failed one stays on record.
create table if not exists comment_actions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  channel_id        uuid not null references channels(id) on delete cascade,
  conversation_id   uuid not null references conversations(id) on delete cascade,
  platform          text not null,
  page_external_id  text not null,
  comment_id        text not null,                     -- the comment's id on the platform
  kind              text not null default 'hide' check (kind in ('hide')),
  attempt           integer not null default 1 check (attempt > 0),
  status            text not null default 'pending' check (status in ('pending','succeeded','failed','unknown')),
  actor_user_id     uuid,                              -- who did it
  error             text,                              -- with tokens and personal data taken out
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  finalized_at      timestamptz,                       -- the inbox and the log say so too
  created_at        timestamptz not null default now()
);
-- Two requests at once ask for the same attempt: one gets it.
create unique index if not exists comment_actions_attempt_idx on comment_actions (workspace_id, comment_id, kind, attempt);
create index if not exists comment_actions_channel_idx on comment_actions (channel_id, status, started_at);
create index if not exists comment_actions_conversation_idx on comment_actions (conversation_id);
alter table comment_actions enable row level security;
-- Who, where, what and when can't be changed afterwards, and nothing can be deleted: only the ending is filled in.
revoke all on comment_actions from public, anon, authenticated, service_role;
grant select, insert, update (status, error, finished_at, finalized_at) on comment_actions to service_role;

-- 8) A reply may only start from the workspace that has the page. The lock makes a move wait
--    for a claim, and a claim see a move, whichever comes first.
create or replace function guard_outbound_action() returns trigger
language plpgsql
set search_path = public
as $$
declare
  h channels;
begin
  if new.status <> 'sending' then return new; end if;
  select c.* into h from channels c join conversations v on v.id = new.conversation_id and v.channel_id = c.id
    where c.id = new.channel_id and c.workspace_id = new.workspace_id for key share of c;
  if h.id is null or h.moved_at is not null then raise exception 'page_moved' using errcode = 'SK003'; end if;
  if h.status <> 'active' then raise exception 'channel_not_connected' using errcode = 'SK003'; end if;
  return new;
end;
$$;
drop trigger if exists outbound_actions_guard on outbound_actions;
create trigger outbound_actions_guard before insert or update of status on outbound_actions for each row execute function guard_outbound_action();

-- The same for hiding a comment. A record starts as pending, and never goes back to it.
create or replace function guard_comment_action() returns trigger
language plpgsql
set search_path = public
as $$
declare
  h channels;
begin
  if tg_op = 'UPDATE' then
    if new.status = 'pending' and old.status <> 'pending' then raise exception 'a finished action cannot start again' using errcode = '23514'; end if;
    return new;
  end if;
  select c.* into h from channels c join conversations v on v.id = new.conversation_id and v.channel_id = c.id
    where c.id = new.channel_id and c.workspace_id = new.workspace_id for key share of c;
  if h.id is null or h.moved_at is not null then raise exception 'page_moved' using errcode = 'SK003'; end if;
  if h.status <> 'active' then raise exception 'channel_not_connected' using errcode = 'SK003'; end if;
  return new;
end;
$$;
drop trigger if exists comment_actions_guard on comment_actions;
create trigger comment_actions_guard before insert or update of status on comment_actions for each row execute function guard_comment_action();

-- 9) Nothing of a page that has moved is ever waiting for someone: work that was still under way
--    in the old workspace, and events it was holding, are kept, closed.
create or replace function guard_moved_conversation() returns trigger
language plpgsql
set search_path = public
as $$
declare
  moved timestamptz;
begin
  if new.status not in ('new','pending_approval','needs_owner','error') then return new; end if;
  select moved_at into moved from channels where id = new.channel_id for key share;
  if moved is not null then
    new.status := 'done';
    new.decision_reason := 'the page moved to another workspace';
    new.error := null;
  end if;
  return new;
end;
$$;
drop trigger if exists conversations_moved_guard on conversations;
create trigger conversations_moved_guard before insert or update of status on conversations for each row execute function guard_moved_conversation();

-- 10) Connects a page to a workspace: the only way a row becomes active. If another workspace had
--    it before, this is the move, all in one transaction.
--    SK001: another workspace has it now. SK002: a reply of the other workspace, or a comment it is hiding, is on its way; try again in a moment.
create or replace function connect_channel(
  p_workspace uuid, p_platform text, p_external_id text, p_page_id text, p_name text, p_username text, p_access_token text, p_actor uuid
) returns setof channels
language plpgsql
set search_path = public
as $$
declare
  prev channels;
  mine channels;
  transfer uuid;
  let_go timestamptz;
  read_from timestamptz;
  n_conversations integer;
  n_drafts integer;
  moves uuid[] := '{}';
begin
  -- One at a time for each page. Then nobody can start a reply on it until this is over.
  perform pg_advisory_xact_lock(hashtextextended('page:' || p_platform || ':' || p_external_id, 0));
  perform 1 from channels where platform = p_platform and external_id = p_external_id order by id for update;

  if exists (select 1 from channels where platform = p_platform and external_id = p_external_id and workspace_id <> p_workspace and status <> 'disconnected') then
    raise exception 'channel_elsewhere' using errcode = 'SK001';
  end if;

  for prev in select * from channels where platform = p_platform and external_id = p_external_id and workspace_id <> p_workspace and moved_at is null loop
    -- 6 minutes: longer than any run may live (SEND_LEASE_MS). A reply that was sent gets a minute to be written down.
    if exists (select 1 from outbound_actions where channel_id = prev.id
               and ((status = 'sending' and started_at > now() - interval '6 minutes') or (status = 'sent' and finalized_at is null and finished_at > now() - interval '1 minute')))
       or exists (select 1 from comment_actions where channel_id = prev.id and status = 'pending' and started_at > now() - interval '6 minutes') then
      raise exception 'page_busy' using errcode = 'SK002';
    end if;
    let_go := coalesce(prev.released_at, now());

    -- Where the new workspace starts to read: where the old one stopped, or at its oldest comment of
    -- the last day that nobody had answered. Read from the platform, with the new workspace's own access.
    read_from := least(
      coalesce(prev.synced_at, let_go),
      (select min(last_inbound_at) from conversations where channel_id = prev.id and kind = 'comment'
        and status in ('new','pending_approval','needs_owner','error') and last_inbound_at > let_go - interval '1 day'),
      (select min((g ->> 'since')::timestamptz) from jsonb_array_elements(prev.sync_gaps) g)
    );
    read_from := greatest(read_from, now() - interval '7 days');

    update channels set moved_at = now(), access_token = null, sync_gaps = '[]'::jsonb where id = prev.id;

    update outbound_actions set status = 'unknown', error = 'interrupted while sending', finished_at = now() where channel_id = prev.id and status = 'sending';
    update comment_actions set status = 'unknown', error = 'interrupted while hiding', finished_at = now() where channel_id = prev.id and status = 'pending';
    update approval_requests set status = 'cancelled', note = 'the page moved to another workspace'
      where status in ('pending','approved') and execution_started_at is null and conversation_id in (select id from conversations where channel_id = prev.id);
    update drafts set status = 'rejected', decided_at = now() where status = 'pending' and conversation_id in (select id from conversations where channel_id = prev.id);
    get diagnostics n_drafts = row_count;
    update agent_executions set cancel_requested = true where status = 'running' and conversation_id in (select id from conversations where channel_id = prev.id);
    update inbound_events set status = 'failed', retryable = false, error = 'the page moved to another workspace', error_kind = 'refused', claimed_until = null
      where channel_id = prev.id and message_id is null and status in ('received','failed') and retryable;
    update jobs set status = 'cancelled', cancel_requested = true, finished_at = now() where workspace_id = prev.workspace_id and status = 'queued' and payload ->> 'channelId' = prev.id::text;
    update conversations set status = 'done', decision_reason = 'the page moved to another workspace', error = null
      where channel_id = prev.id and status in ('new','pending_approval','needs_owner','error');
    get diagnostics n_conversations = row_count;

    insert into channel_transfers (platform, external_id, from_workspace, to_workspace, from_channel, actor_user_id, released_at, closed_conversations, dropped_drafts)
      values (p_platform, p_external_id, prev.workspace_id, p_workspace, prev.id, p_actor, prev.released_at, n_conversations, n_drafts) returning id into transfer;
    moves := moves || transfer;
    insert into action_log (brand_id, workspace_id, kind, ref_id, detail)
      select slug, id, 'page_moved_out', prev.id, jsonb_build_object('transfer', transfer, 'page', prev.name, 'platform', p_platform, 'closed_conversations', n_conversations, 'dropped_drafts', n_drafts)
      from workspaces where id = prev.workspace_id;
  end loop;

  insert into channels as c (workspace_id, platform, external_id, page_id, name, username, access_token)
    values (p_workspace, p_platform, p_external_id, p_page_id, p_name, p_username, p_access_token)
  on conflict (workspace_id, platform, external_id) do update set
    page_id = excluded.page_id, name = excluded.name, username = excluded.username, access_token = excluded.access_token,
    status = 'active', error = null, released_at = null, moved_at = null
  returning * into mine;

  if transfer is not null then
    update channels set synced_at = read_from, sync_gaps = '[]'::jsonb, sync_rev = sync_rev + 1, messages_from = greatest(let_go - interval '1 day', now() - interval '7 days')
      where id = mine.id returning * into mine;
    update channel_transfers set to_channel = mine.id where id = any (moves);
    insert into action_log (brand_id, workspace_id, kind, ref_id, detail)
      select slug, id, 'page_moved_in', mine.id, jsonb_build_object('transfer', transfer, 'page', p_name, 'platform', p_platform, 'actor', p_actor) from workspaces where id = p_workspace;
  end if;
  return next mine;
end;
$$;

revoke all on function connect_channel(uuid, text, text, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function guard_outbound_action() from public, anon, authenticated;
revoke all on function guard_comment_action() from public, anon, authenticated;
revoke all on function guard_moved_conversation() from public, anon, authenticated;
grant execute on function connect_channel(uuid, text, text, text, text, text, text, uuid) to service_role;

commit;

notify pgrst, 'reload schema';

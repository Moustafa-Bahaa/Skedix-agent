-- REVIEW ONLY: NOT a migration; do not run on production or an existing remote project.
-- Test on a disposable PostgreSQL 17 database after 0001..0014.
-- Load order: this file, message_lifecycle_work.sql, then (at activation only) message_lifecycle_enforce.sql.
-- The app uses it only while MESSAGE_LIFECYCLE=on. Undone by message_lifecycle_remove.sql.
begin;

alter table public.channels add column if not exists connection_rev bigint not null default 0;
alter table public.messages add column if not exists deleted_at timestamptz;
alter table public.conversations add column if not exists context_rev bigint not null default 0;
-- A draft must eventually carry the revision observed when context was read, not when it was saved.
-- Existing drafts remain NULL; no automatic backfill can prove their context was current.
alter table public.drafts add column if not exists context_rev bigint;
alter table public.approval_requests add column if not exists context_rev bigint;
alter table public.outbound_actions add column if not exists context_rev bigint;
alter table public.outbound_actions add column if not exists connection_rev bigint;
alter table public.outbound_actions add column if not exists dispatch_started_at timestamptz;
alter table public.outbound_actions add column if not exists redacted_at timestamptz;
-- A person's explicit reply to a chat that was answered already. Never set for what goes out by itself.
alter table public.outbound_actions add column if not exists follow_up boolean not null default false;
-- The approval this reply was sent on. Checked by the reservation and again by the permit.
alter table public.outbound_actions add column if not exists approval_id uuid;

create or replace function public.bump_message_connection_rev() returns trigger
language plpgsql set search_path = public as $$
begin
  if row(new.workspace_id,new.platform,new.external_id,new.page_id,new.access_token,new.status,new.released_at,new.moved_at)
     is distinct from row(old.workspace_id,old.platform,old.external_id,old.page_id,old.access_token,old.status,old.released_at,old.moved_at) then
    new.connection_rev := old.connection_rev + 1;
  else
    new.connection_rev := old.connection_rev;
  end if;
  return new;
end;
$$;
drop trigger if exists channels_message_connection_rev on public.channels;
create trigger channels_message_connection_rev before update on public.channels
for each row execute function public.bump_message_connection_rev();

create table if not exists public.message_tombstones (
  workspace_id uuid not null,
  channel_id uuid not null,
  external_id text not null check (length(external_id) between 1 and 1000 and external_id = btrim(external_id) and external_id !~ '[[:cntrl:]]'),
  deleted_at timestamptz not null,
  primary key (channel_id, external_id),
  foreign key (channel_id,workspace_id) references public.channels(id,workspace_id) on delete cascade
);
alter table public.message_tombstones enable row level security;
revoke all on public.message_tombstones from public, anon, authenticated, service_role;
alter table public.message_tombstones add column if not exists applied_at timestamptz;
grant select, insert, update (applied_at) on public.message_tombstones to service_role;

-- Minimal durable routing data until erasure commits. No body, name, raw payload or token.
create table if not exists public.pending_message_deletions (
  channel_id uuid not null,
  external_id text not null,
  workspace_id uuid not null,
  contact_id text not null check (length(contact_id) between 1 and 1000 and contact_id=btrim(contact_id) and contact_id !~ '[[:cntrl:]]'),
  direction text not null check (direction in ('in','out')),
  received_at timestamptz not null default now(),
  primary key (channel_id,external_id),
  foreign key (channel_id,external_id) references public.message_tombstones(channel_id,external_id) on delete cascade,
  foreign key (channel_id,workspace_id) references public.channels(id,workspace_id) on delete cascade
);
-- How often erasing was tried, and when to try next. error_code is an SQLSTATE, never a message.
alter table public.pending_message_deletions add column if not exists attempts integer not null default 0;
alter table public.pending_message_deletions add column if not exists next_attempt_at timestamptz not null default now();
alter table public.pending_message_deletions add column if not exists error_code text check (error_code is null or error_code ~ '^[0-9A-Z]{5,8}$');
create index if not exists pending_message_deletions_due_idx on public.pending_message_deletions (next_attempt_at);
alter table public.pending_message_deletions enable row level security;
revoke all on public.pending_message_deletions from public, anon, authenticated, service_role;
grant select,insert,delete,update (attempts,next_attempt_at,error_code) on public.pending_message_deletions to service_role;

-- Guard both stored bodies and the raw/normalized event that could resurrect a deleted body.
-- SK005: the message was deleted. modules/events treats it as an ending, not as a failure.
create or replace function public.guard_message_tombstone() returns trigger
language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare v conversations; blocked boolean;
begin
  select * into v from public.conversations where id=new.conversation_id;
  if v.id is null or v.workspace_id is distinct from new.workspace_id then
    raise exception 'invalid message ownership' using errcode='SK004';
  end if;
  if tg_op='UPDATE' then
    if old.deleted_at is not null and (new.deleted_at is distinct from old.deleted_at or new.text <> '' or new.author_name is not null
        or new.external_id is distinct from old.external_id or new.conversation_id is distinct from old.conversation_id
        or new.workspace_id is distinct from old.workspace_id) then
      raise exception 'deleted message cannot be restored' using errcode='SK005';
    end if;
  end if;
  if tg_op='UPDATE' and (v.kind='message' or exists(select 1 from public.conversations where id=old.conversation_id and kind='message')) and row(old.conversation_id,old.workspace_id,old.external_id,old.direction,old.created_at)
      is distinct from row(new.conversation_id,new.workspace_id,new.external_id,new.direction,new.created_at) then
    raise exception 'message identity is immutable' using errcode='SK004';
  end if;
  if v.kind <> 'message' or new.external_id is null then
    if new.deleted_at is not null then raise exception 'invalid deletion marker' using errcode='SK005'; end if;
    return new;
  end if;
  -- New rows serialize with erasure. Existing rows already have a row lock; do not
  -- take a channel lock after it. Their identity is immutable, so erasure either
  -- follows the update and scrubs it, or the update sees the existing tombstone.
  if tg_op='INSERT' then
    perform 1 from public.channels where id=v.channel_id and workspace_id=v.workspace_id for no key update;
    if not found then raise exception 'invalid message channel' using errcode='SK004'; end if;
  end if;
  select exists(select 1 from public.message_tombstones where channel_id=v.channel_id and external_id=new.external_id) into blocked;
  if blocked and (tg_op='INSERT' or new.deleted_at is null or new.text <> '' or new.author_name is not null) then
    raise exception 'message is deleted' using errcode='SK005';
  end if;
  if not blocked and new.deleted_at is not null then raise exception 'invalid deletion marker' using errcode='SK005'; end if;
  return new;
end;
$$;
drop trigger if exists messages_tombstone_guard on public.messages;
create trigger messages_tombstone_guard before insert or update of text,author_name,deleted_at,external_id,conversation_id,workspace_id,direction,created_at
on public.messages for each row execute function public.guard_message_tombstone();

create or replace function public.guard_message_event_tombstone() returns trigger
language plpgsql set search_path = public set lock_timeout = '5s' as $$
begin
  if tg_op='UPDATE' then
    if (old.type='message' or new.type='message') and row(old.channel_id,old.workspace_id,old.type,old.external_id) is distinct from row(new.channel_id,new.workspace_id,new.type,new.external_id) then
      raise exception 'message event identity is immutable' using errcode='SK004';
    end if;
  end if;
  if new.type <> 'message' then return new; end if;
  -- Do not keep unmatchable raw private payloads from rejected deliveries.
  if new.status='rejected' then new.raw := null; end if;
  if new.external_id is null then return new; end if;
  if tg_op='INSERT' then
    perform 1 from public.channels where id=new.channel_id and workspace_id=new.workspace_id for no key update;
    if not found then raise exception 'invalid event channel' using errcode='SK004'; end if;
  elsif old.status='processed' and old.result='message deleted' and old.event='{}'::jsonb and old.raw is null then
    -- A stale completion/failure must not undo a scrubbed terminal event.
    if new.raw is not null or new.event is distinct from '{}'::jsonb then
      raise exception 'message event is deleted' using errcode='SK005';
    end if;
    return null;
  end if;
  if exists(select 1 from public.message_tombstones where channel_id=new.channel_id and external_id=new.external_id)
     and (tg_op='INSERT' or new.raw is not null or new.event is distinct from '{}'::jsonb or new.status <> 'processed' or new.retryable
          or new.error is not null or new.error_kind is not null or new.claimed_until is not null
          or new.result is distinct from 'message deleted') then
    raise exception 'message event is deleted' using errcode='SK005';
  end if;
  return new;
end;
$$;
drop trigger if exists inbound_message_tombstone_guard on public.inbound_events;
create trigger inbound_message_tombstone_guard before insert or update on public.inbound_events
for each row execute function public.guard_message_event_tombstone();

-- Any material DM context change invalidates a captured revision, including out-of-order messages.
-- Deletion leaves a scrubbed row, so the UPDATE also bumps context_rev. A future write path must
-- take the channel lock before conversation/message locks. Review deadlocks on actual PostgreSQL.
create or replace function public.bump_message_context_rev() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op='UPDATE' then
    if row(old.text,old.author_name,old.deleted_at,old.external_id,old.direction,old.created_at,old.conversation_id,old.workspace_id)
        is not distinct from row(new.text,new.author_name,new.deleted_at,new.external_id,new.direction,new.created_at,new.conversation_id,new.workspace_id) then return new; end if;
    if old.conversation_id is distinct from new.conversation_id then
      update public.conversations set context_rev=context_rev+1 where id=old.conversation_id and workspace_id=old.workspace_id and kind='message';
    end if;
  end if;
  if tg_op='DELETE' then
    update public.conversations set context_rev=context_rev+1 where id=old.conversation_id and workspace_id=old.workspace_id and kind='message';
    return old;
  end if;
  update public.conversations set context_rev=context_rev+1 where id=new.conversation_id and workspace_id=new.workspace_id and kind='message';
  return new;
end;
$$;
drop trigger if exists messages_context_rev on public.messages;
create trigger messages_context_rev after insert or update of text,author_name,deleted_at,external_id,direction,created_at,conversation_id,workspace_id or delete
on public.messages for each row execute function public.bump_message_context_rev();

-- The trusted, signature-verified ingress must resolve the original workspace/channel.
-- Commit registration before attempting cleanup; a failed cleanup leaves a durable retry item.
-- Pending erasure holds back new versioned work in the same chat until it is done; other chats go on.
create or replace function public.register_message_deletion(
  p_workspace uuid, p_channel uuid, p_mid text, p_contact text, p_direction text, p_at timestamptz
) returns text language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare applied timestamptz;
begin
  if p_mid is null or p_contact is null or length(p_mid) not between 1 and 1000 or length(p_contact) not between 1 and 1000
     or p_mid <> btrim(p_mid) or p_contact <> btrim(p_contact) or p_mid ~ '[[:cntrl:]]' or p_contact ~ '[[:cntrl:]]'
     or p_direction is null or p_direction not in ('in','out') or p_at is null or not isfinite(p_at) or p_at > now()+interval '1 day' then
    raise exception 'invalid message deletion' using errcode='22023';
  end if;
  -- Erasure is intentionally different from sending: an already verified notice
  -- may be processed for its original owner even after disconnect/token refresh.
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then raise exception 'invalid deletion ownership' using errcode='SK004'; end if;
  if exists (select 1 from public.messages m join public.conversations v on v.id=m.conversation_id
    where v.channel_id=p_channel and v.kind='message' and m.external_id=p_mid
      and (v.workspace_id<>p_workspace or m.workspace_id<>p_workspace or v.thread_key<>p_contact or m.direction<>p_direction)) then
    raise exception 'message identity conflict' using errcode='SK004';
  end if;
  if exists (select 1 from public.inbound_events e where e.channel_id=p_channel and e.type='message' and e.external_id=p_mid
      and e.status <> 'rejected' and e.event is distinct from '{}'::jsonb
      and ((e.event->>'threadKey') is distinct from p_contact or (e.event->>'direction') is distinct from p_direction)) then
    raise exception 'message event identity conflict' using errcode='SK004';
  end if;
  if exists (select 1 from public.outbound_actions a join public.conversations v on v.id=a.conversation_id
    where a.channel_id=p_channel and a.external_id=p_mid and v.kind='message'
      and (a.workspace_id<>p_workspace or v.workspace_id<>p_workspace or v.thread_key<>p_contact or p_direction<>'out')) then
    raise exception 'outbound identity conflict' using errcode='SK004';
  end if;
  if exists(select 1 from public.pending_message_deletions where channel_id=p_channel and external_id=p_mid
      and (workspace_id<>p_workspace or contact_id<>p_contact or direction<>p_direction)) then
    raise exception 'deletion routing conflict' using errcode='SK004';
  end if;
  select applied_at into applied from public.message_tombstones where channel_id=p_channel and external_id=p_mid;
  if found then
    if applied is not null then return 'already_applied'; end if;
    if exists(select 1 from public.pending_message_deletions where channel_id=p_channel and external_id=p_mid) then return 'already_pending'; end if;
  end if;
  insert into public.message_tombstones(workspace_id,channel_id,external_id,deleted_at)
    values(p_workspace,p_channel,p_mid,p_at) on conflict(channel_id,external_id) do nothing;
  insert into public.pending_message_deletions(channel_id,external_id,workspace_id,contact_id,direction)
    values(p_channel,p_mid,p_workspace,p_contact,p_direction);
  return 'registered';
end;
$$;

-- Atomic cleanup of an already registered notice.
create or replace function public.apply_message_deletion(
  p_workspace uuid, p_channel uuid, p_mid text
) returns integer language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare v_id uuid; v_msg uuid; affected integer; existing_deletion timestamptz; newest messages; newest_count integer;
  pending pending_message_deletions; p_contact text; p_direction text; since timestamptz;
begin
  perform set_config('skedix.message_rpc','on',true);
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then raise exception 'invalid deletion ownership' using errcode='SK004'; end if;
  select * into pending from public.pending_message_deletions where channel_id=p_channel and external_id=p_mid and workspace_id=p_workspace;
  if not found then
    if exists(select 1 from public.message_tombstones where channel_id=p_channel and external_id=p_mid and applied_at is not null) then return 0; end if;
    raise exception 'missing verified deletion notice' using errcode='SK004';
  end if;
  p_contact:=pending.contact_id; p_direction:=pending.direction;
  select deleted_at into existing_deletion from public.message_tombstones where channel_id=p_channel and external_id=p_mid;
  select id into v_id from public.conversations where channel_id=p_channel and workspace_id=p_workspace and kind='message' and thread_key=p_contact;
  select id into v_msg from public.messages where conversation_id=v_id and workspace_id=p_workspace and external_id=p_mid and direction=p_direction;
  -- A duplicate must not invalidate a new draft created after the first deletion.
  update public.messages set text='', author_name=null, deleted_at=existing_deletion, processing_until=null
    where id=v_msg and deleted_at is null;
  get diagnostics affected = row_count;
  update public.inbound_events set raw=null,event='{}'::jsonb,status='processed',result='message deleted',retryable=false,
    claimed_until=null,error=null,error_kind=null,processed_at=coalesce(processed_at,now())
    where workspace_id=p_workspace and channel_id=p_channel and type='message' and external_id=p_mid;
  update public.jobs j set status='cancelled',cancel_requested=true,finished_at=now(),error=null,error_kind=null
    where j.workspace_id=p_workspace and j.status='queued' and j.type='process_event'
      and exists(select 1 from public.inbound_events e where e.workspace_id=p_workspace and e.channel_id=p_channel
        and e.type='message' and e.external_id=p_mid and j.payload->>'eventId'=e.id::text);
  -- If the message was never stored, a matching outbound action may still hold its body.
  -- A deletion before first delivery has no message context to invalidate.
  if v_id is null or (affected=0 and not exists(select 1 from public.outbound_actions where workspace_id=p_workspace and channel_id=p_channel and conversation_id=v_id and external_id=p_mid)) then
    update public.message_tombstones set applied_at=now() where channel_id=p_channel and external_id=p_mid;
    delete from public.pending_message_deletions where channel_id=p_channel and external_id=p_mid;
    return 0;
  end if;
  if affected=0 then update public.conversations set context_rev=context_rev+1 where id=v_id and workspace_id=p_workspace; end if;
  -- The conversation context may have included the removed message. Invalidate pending work conservatively.
  -- Keep activity timestamp monotonic; last inbound tracks the latest surviving inbound.
  select * into newest from public.messages where conversation_id=v_id and workspace_id=p_workspace and deleted_at is null order by created_at desc,id limit 1;
  select count(*) into newest_count from public.messages where conversation_id=v_id and workspace_id=p_workspace and deleted_at is null and created_at=newest.created_at;
  update public.conversations set last_message_text=case when newest_count=1 then newest.text else null end,
    last_inbound_at=(select max(created_at) from public.messages where conversation_id=v_id and workspace_id=p_workspace and deleted_at is null and direction='in'),
    classification=null, category=null, error=null,
    status=case when status in ('new','pending_approval','error') then 'needs_owner' else status end,
    decision_reason=case when status in ('new','pending_approval','error','needs_owner') then 'message deleted; review conversation' else null end where id=v_id and workspace_id=p_workspace;
  update public.drafts set text='', final_text=null, error=null,
    status=case when status='pending' then 'rejected' else status end,
    decided_at=case when status='pending' then now() else decided_at end
    where conversation_id=v_id and (message_id=v_msg or status='pending' or sent_external_id=p_mid);
  -- Whatever was written after the message arrived may quote it. What was sent stays as it was sent;
  -- the agent's own first wording, and replies that never left, do not.
  select created_at-interval '5 minutes' into since from public.messages where id=v_msg;
  update public.drafts set text='', final_text=null, error=null
    where conversation_id=v_id and p_direction='in' and status in ('rejected','failed') and created_at>=since and text<>'';
  update public.drafts set text=final_text
    where conversation_id=v_id and p_direction='in' and status='sent' and created_at>=since and final_text is not null and text<>final_text;
  update public.approval_requests a set input='{}'::jsonb,content=null,reason='message deleted',risk_reasons='[]'::jsonb,error=null,note='message deleted; review required'
    where a.workspace_id=p_workspace and a.conversation_id=v_id and p_direction='in' and a.created_at>=since
      and a.status in ('rejected','expired','cancelled','execution_failed') and a.content is not null;
  update public.outbound_actions set text='',redacted_at=coalesce(redacted_at,now())
    where workspace_id=p_workspace and conversation_id=v_id and p_direction='in' and status='failed' and started_at>=since and text<>'';
  update public.approval_requests set input='{}'::jsonb,content=null,reason='message deleted',risk_reasons='[]'::jsonb,error=null,
    status=case when status in ('pending','approved') and execution_started_at is null then 'cancelled' else status end,
    note='message deleted; review required'
    where workspace_id=p_workspace and conversation_id=v_id
      and (message_id=v_msg or status in ('pending','approved') or draft_id in (select id from public.drafts where conversation_id=v_id and sent_external_id=p_mid));
  -- Preserve action outcome and attribution, not text derived from a deleted target.
  -- Never infer that a legacy sending action definitely has not reached the provider.
  update public.outbound_actions set text='', error=null, redacted_at=coalesce(redacted_at,now()),
    status=case when status='sending' and context_rev is not null and dispatch_started_at is null then 'failed' else status end,
    finished_at=case when status='sending' and context_rev is not null and dispatch_started_at is null then now() else finished_at end
    where workspace_id=p_workspace and channel_id=p_channel and conversation_id=v_id
      and (message_id=v_msg or external_id=p_mid or status in ('sending','unknown') or draft_id in (select id from public.drafts where conversation_id=v_id and sent_external_id=p_mid));
  update public.action_log l set detail=(l.detail - array['text','final_text','content','input','reason','error','detail']) || jsonb_build_object('redacted',true)
    where l.workspace_id=p_workspace and (
      l.id in (select id from public.outbound_actions where workspace_id=p_workspace and conversation_id=v_id and redacted_at is not null)
      or l.ref_id in (select id from public.outbound_actions where workspace_id=p_workspace and conversation_id=v_id and redacted_at is not null)
      or l.ref_id in (select id from public.approval_requests where workspace_id=p_workspace and conversation_id=v_id and note='message deleted; review required')
      -- Legacy reply audits may have only the conversation ID, not an action ID.
      or (l.ref_id=v_id and l.kind in ('auto_reply','quick_reply','owner_reply','send_failed','send_unknown','send_confirmed','send_not_posted')));
  update public.agent_executions set cancel_requested=case when status='running' then true else cancel_requested end,
    reason=null,steps='[]'::jsonb,error=null
    where workspace_id=p_workspace and conversation_id=v_id and (message_id=v_msg or status='running');
  update public.jobs set status=case when status='queued' then 'cancelled' else status end,
    cancel_requested=true,finished_at=case when status='queued' then now() else finished_at end,error=null,error_kind=null
    where workspace_id=p_workspace and status in ('queued','running') and
      ((type='run_agent' and (payload->>'messageId'=v_msg::text or payload->>'conversationId'=v_id::text))
       or (type='send_notification' and payload->>'conversationId'=v_id::text));
  update public.message_tombstones set applied_at=now() where channel_id=p_channel and external_id=p_mid;
  delete from public.pending_message_deletions where channel_id=p_channel and external_id=p_mid;
  return affected;
end;
$$;

-- A verified notice for a page: finds which of our rows of that page it concerns. The page's row that is
-- connected now is always told, also about a message it has not seen yet. A copy that stayed with a workspace
-- the page left is erased only if p_prior says so; otherwise it is reported as 'prior_copy', for a person to decide.
create or replace function public.register_page_message_deletion(
  p_platform text, p_account text, p_mid text, p_contact text, p_direction text, p_at timestamptz, p_prior boolean default false
) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare c record; seen boolean; r text; answer jsonb := '[]'::jsonb;
begin
  for c in select id,workspace_id,status,moved_at from public.channels where platform=p_platform and external_id=p_account order by id for no key update loop
    seen := exists(select 1 from public.messages m join public.conversations v on v.id=m.conversation_id where v.channel_id=c.id and v.kind='message' and m.external_id=p_mid)
      or exists(select 1 from public.inbound_events e where e.channel_id=c.id and e.type='message' and e.external_id=p_mid)
      or exists(select 1 from public.outbound_actions a where a.channel_id=c.id and a.external_id=p_mid);
    if c.status='disconnected' and not seen then continue; end if;
    if c.moved_at is not null and not coalesce(p_prior,false) then
      answer := answer || jsonb_build_object('workspaceId',c.workspace_id,'channelId',c.id,'result','prior_copy');
      continue;
    end if;
    begin
      r := public.register_message_deletion(c.workspace_id,c.id,p_mid,p_contact,p_direction,p_at);
    exception when sqlstate 'SK004' then r := 'conflict';
    end;
    answer := answer || jsonb_build_object('workspaceId',c.workspace_id,'channelId',c.id,'result',r);
  end loop;
  return answer;
end;
$$;
revoke all on function public.register_page_message_deletion(text,text,text,text,text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.register_page_message_deletion(text,text,text,text,text,timestamptz,boolean) to service_role;

-- Cleanup did not work: the notice stays, and is tried again later. It is never given up.
create or replace function public.defer_message_deletion(p_workspace uuid, p_channel uuid, p_mid text, p_code text)
returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.pending_message_deletions set attempts=attempts+1,
    next_attempt_at=now()+least(interval '1 minute'*power(2,least(attempts,9)),interval '6 hours'),
    error_code=case when p_code ~ '^[0-9A-Z]{5,8}$' then p_code else 'XX000' end
    where channel_id=p_channel and workspace_id=p_workspace and external_id=p_mid returning attempts into n;
  return coalesce(n,0);
end;
$$;
revoke all on function public.defer_message_deletion(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.defer_message_deletion(uuid,uuid,text,text) to service_role;

revoke all on function public.register_message_deletion(uuid,uuid,text,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.apply_message_deletion(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.register_message_deletion(uuid,uuid,text,text,text,timestamptz) to service_role;
grant execute on function public.apply_message_deletion(uuid,uuid,text) to service_role;

revoke all on function public.bump_message_connection_rev() from public, anon, authenticated;
revoke all on function public.guard_message_tombstone() from public, anon, authenticated;
revoke all on function public.guard_message_event_tombstone() from public, anon, authenticated;
revoke all on function public.bump_message_context_rev() from public, anon, authenticated;
commit;
notify pgrst, 'reload schema';

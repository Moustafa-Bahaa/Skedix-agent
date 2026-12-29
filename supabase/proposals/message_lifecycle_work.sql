-- REVIEW ONLY: NOT a migration. Load after message_lifecycle.sql.
-- What the app calls for private messages while MESSAGE_LIFECYCLE=on (lib/message-work.ts).
-- Authentication, policy, approval authority, quota and platform permissions stay with the app.
-- No transaction here stays open across a call to the model or the platform.
begin;

-- Whether work captured earlier is still good. Locks, always in this order: channel, conversation, then
-- drafts/approvals/actions. 'ready', or why not. p_follow: a person asked for it, so a chat that was
-- answered or closed is fine; a newer message of the customer never is.
create or replace function public.message_work_state(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid,
  p_connection bigint, p_context bigint, p_follow boolean default false
) returns text language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare v conversations; m messages;
begin
  if p_connection is null or p_context is null or p_message is null then return 'missing'; end if;
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace
    and status='active' and moved_at is null and connection_rev=p_connection for no key update;
  if not found then return 'connection'; end if;
  select * into v from public.conversations where id=p_conversation and channel_id=p_channel and workspace_id=p_workspace and kind='message' for no key update;
  if not found then return 'missing'; end if;
  select * into m from public.messages where id=p_message and conversation_id=v.id and workspace_id=p_workspace and direction='in';
  if not found then return 'missing'; end if;
  if m.deleted_at is not null or exists(select 1 from public.message_tombstones where channel_id=p_channel and external_id=m.external_id) then return 'deleted'; end if;
  if exists(select 1 from public.pending_message_deletions where channel_id=p_channel and workspace_id=p_workspace and contact_id=v.thread_key) then return 'pending_deletion'; end if;
  if exists(select 1 from public.messages n where n.conversation_id=v.id and n.deleted_at is null and n.direction='in' and n.id<>m.id and n.created_at>m.created_at) then return 'newer_message'; end if;
  if not coalesce(p_follow,false) then
    if exists(select 1 from public.messages n where n.conversation_id=v.id and n.deleted_at is null and n.direction='in' and n.id<>m.id and n.created_at=m.created_at) then return 'ambiguous'; end if;
    if exists(select 1 from public.messages n where n.conversation_id=v.id and n.deleted_at is null and n.direction='out' and n.created_at>=m.created_at) then return 'answered'; end if;
    if v.status not in ('new','pending_approval','needs_owner','error') then return 'closed'; end if;
  end if;
  if v.context_rev<>p_context then return 'changed'; end if;
  return 'ready';
end;
$$;

create or replace function public.message_context_current(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_context bigint, p_follow boolean default false
) returns boolean language sql set search_path = public as $$
  select public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,p_context,p_follow)='ready'
$$;

-- The message and the visible history of its chat, with the revisions they were read at, in one transaction.
-- {"state": why not} when it can't be worked on. Revisions are decimal strings.
create or replace function public.read_message_work_context(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_limit integer default 20, p_follow boolean default false
) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare rev bigint; state text; history jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid message history limit' using errcode='22023'; end if;
  -- The channel first, like everyone else.
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  select context_rev into rev from public.conversations where id=p_conversation and workspace_id=p_workspace and channel_id=p_channel and kind='message' for no key update;
  state := public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,rev,p_follow);
  if state<>'ready' then return jsonb_build_object('state',state,'contextRevision',rev::text); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'direction',r.direction,'text',r.text,'createdAt',r.created_at) order by r.created_at,r.id),'[]'::jsonb) into history
  from (select id,direction,text,created_at from public.messages where conversation_id=p_conversation and workspace_id=p_workspace
    and deleted_at is null order by created_at desc,id desc limit p_limit) r;
  return jsonb_build_object('state','ready','connectionRevision',p_connection::text,'contextRevision',rev::text,'targetId',p_message,'messages',history);
end;
$$;

-- What a run learned or decided about the chat, only while all it was read from still holds: the page and its connection, the
-- message, no notice of a deletion, the context. A chat that was closed keeps its status, and still takes the rest.
create or replace function public.patch_versioned_message_conversation(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_context bigint, p_patch jsonb, p_follow boolean default false
) returns boolean language plpgsql set search_path = public as $$
declare state text; q record;
begin
  if p_patch is null or jsonb_typeof(p_patch)<>'object' or p_patch='{}'::jsonb
    or p_patch-array['status','category','classification','decision_reason','error']<>'{}'::jsonb
    or (p_patch?'status' and jsonb_typeof(p_patch->'status')<>'string') then raise exception 'invalid conversation change' using errcode='22023'; end if;
  state := public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,p_context,p_follow);
  if state<>'ready' and (state<>'closed' or p_patch?'status') then return false; end if;
  select * into q from jsonb_to_record(p_patch) as x(status text,category text,decision_reason text,error text);
  update public.conversations set
    status=coalesce(q.status,status),
    category=case when p_patch?'category' then q.category else category end,
    classification=case when p_patch?'classification' then nullif(p_patch->'classification','null'::jsonb) else classification end,
    decision_reason=case when p_patch?'decision_reason' then q.decision_reason else decision_reason end,
    error=case when p_patch?'error' then q.error else error end
    where id=p_conversation and context_rev=p_context;
  return found;
end;
$$;

-- A reservation made for an earlier state of the chat can never get its permit. Given back here, so that it doesn't
-- hold up the reply to what came after. Its own run finds it gone.
create or replace function public.drop_stale_reservation(p_conversation uuid, p_context bigint) returns void language plpgsql set search_path = public as $$
begin
  perform set_config('skedix.message_rpc','on',true);
  update public.outbound_actions set status='failed',text='',redacted_at=coalesce(redacted_at,now()),error='the conversation moved on',finished_at=now()
    where conversation_id=p_conversation and status='sending' and dispatch_started_at is null and context_rev is not null and context_rev<>p_context;
end;
$$;

-- Saves a draft written from the captured context, in place of any that waits. No row: the context is no longer that one.
create or replace function public.save_versioned_message_draft(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_context bigint,
  p_text text, p_model text, p_confidence real, p_sources jsonb default null, p_follow boolean default false
) returns setof public.drafts language plpgsql set search_path = public as $$
begin
  if p_text is null or length(btrim(p_text))=0 or length(p_text)>20000 then raise exception 'invalid draft' using errcode='22023'; end if;
  if public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,p_context,p_follow)<>'ready' then return; end if;
  perform set_config('skedix.message_rpc','on',true);
  update public.approval_requests set status='cancelled',note='replaced by a newer reply'
    where conversation_id=p_conversation and status in ('pending','approved') and execution_started_at is null
      and draft_id in (select id from public.drafts where conversation_id=p_conversation and status='pending');
  update public.drafts set status='rejected',decided_at=now() where conversation_id=p_conversation and status='pending';
  return query insert into public.drafts(conversation_id,message_id,text,model,confidence,sources,context_rev)
    values(p_conversation,p_message,p_text,p_model,p_confidence,p_sources,p_context) returning *;
end;
$$;

-- Puts a request (or a person's decision, already made) on record, for the captured context only.
create or replace function public.save_versioned_message_approval(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_context bigint,
  p_draft uuid, p_payload jsonb, p_follow boolean default false
) returns setof public.approval_requests language plpgsql set search_path = public as $$
declare d drafts; q record;
begin
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'invalid approval' using errcode='22023'; end if;
  if public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,p_context,p_follow)<>'ready' then return; end if;
  if p_draft is not null then
    select * into d from public.drafts where id=p_draft and conversation_id=p_conversation and message_id=p_message for no key update;
    if not found or d.status<>'pending' or d.context_rev is distinct from p_context then return; end if;
  end if;
  select * into q from jsonb_to_record(p_payload) as x(tool text,input jsonb,content text,fingerprint text,reason text,risk text,risk_reasons jsonb,permissions text[],expires_at timestamptz,
    created_by uuid,agent_execution_id uuid,status text,decided_by uuid,decided_at timestamptz,execution_started_at timestamptz,executed_by uuid);
  if q.expires_at is null or q.input is null or jsonb_typeof(q.input)<>'object' or coalesce(q.status,'pending') not in ('pending','approved')
    or (coalesce(q.status,'pending')='pending' and (q.expires_at<=now() or q.decided_at is not null or q.execution_started_at is not null))
    or (q.status='approved' and (q.decided_at is null or q.execution_started_at is null)) then raise exception 'invalid approval' using errcode='22023'; end if;
  if q.agent_execution_id is not null and not exists(select 1 from public.agent_executions where id=q.agent_execution_id and workspace_id=p_workspace and conversation_id=p_conversation and not cancel_requested) then return; end if;
  perform set_config('skedix.message_rpc','on',true);
  return query insert into public.approval_requests(workspace_id,conversation_id,message_id,draft_id,agent_execution_id,tool,input,content,fingerprint,reason,risk,risk_reasons,permissions,expires_at,created_by,
      context_rev,status,decided_by,decided_at,execution_started_at,executed_by)
    values(p_workspace,p_conversation,p_message,p_draft,q.agent_execution_id,q.tool,q.input,q.content,q.fingerprint,q.reason,q.risk,coalesce(q.risk_reasons,'[]'::jsonb),q.permissions,q.expires_at,q.created_by,
      p_context,coalesce(q.status,'pending'),q.decided_by,q.decided_at,q.execution_started_at,q.executed_by)
    on conflict do nothing returning *;
end;
$$;

-- Whether this approval is being carried out right now, for exactly these words in this context.
create or replace function public.message_approval_covers(p_workspace uuid, p_conversation uuid, p_message uuid, p_draft uuid, p_context bigint, p_approval uuid, p_text text)
returns boolean language sql stable set search_path = public as $$
  select exists(select 1 from public.approval_requests where id=p_approval and workspace_id=p_workspace and conversation_id=p_conversation and message_id=p_message
    and draft_id is not distinct from p_draft and context_rev=p_context and status='approved' and execution_started_at is not null and execution_started_at<=expires_at
    and btrim(input->>'text')=btrim(p_text))
$$;

-- Reserves the one reply that may be on its way in a chat. NOT permission to contact the platform: see permit_message_reply.
-- What goes out by itself needs an open chat whose last word is the message being answered. A person may write
-- again after an answer (p_follow), in their own name: with the approval that covers the words, or as their own decision.
create or replace function public.claim_message_reply(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid, p_connection bigint, p_context bigint,
  p_kind text, p_key text, p_text text, p_draft uuid default null, p_actor uuid default null, p_creator uuid default null, p_approver uuid default null,
  p_approval uuid default null, p_follow boolean default false
) returns setof public.outbound_actions language plpgsql set search_path = public as $$
declare v conversations; m messages; d drafts; was outbound_actions;
begin
  if p_kind is null or p_kind not in ('auto_reply','quick_reply','owner_reply') or p_key is null or length(p_key) not between 1 and 500
    or p_text is null or length(btrim(p_text))=0 or length(p_text)>20000 or (coalesce(p_follow,false) and p_kind<>'owner_reply')
    or (p_kind<>'owner_reply' and p_approval is not null) then raise exception 'invalid reply reservation' using errcode='22023'; end if;
  if public.message_work_state(p_workspace,p_channel,p_conversation,p_message,p_connection,p_context,p_follow)<>'ready' then return; end if;
  select * into v from public.conversations where id=p_conversation;
  select * into m from public.messages where id=p_message;
  if (not coalesce(p_follow,false) and v.status='error') or m.created_at<=now()-interval '24 hours' or m.created_at>now()+interval '1 day' then return; end if;
  if p_kind='owner_reply' and p_approval is null and (p_approver is null or p_approver is distinct from p_actor) then return; end if;
  if p_approval is not null and not public.message_approval_covers(p_workspace,p_conversation,p_message,p_draft,p_context,p_approval,p_text) then return; end if;
  -- Another key does not make a second reply to the same message right.
  if not coalesce(p_follow,false) and exists(select 1 from public.outbound_actions where conversation_id=p_conversation and message_id=p_message and status='sent') then return; end if;
  if p_draft is not null then
    select * into d from public.drafts where id=p_draft and conversation_id=p_conversation and message_id=p_message for no key update;
    if not found or d.status<>'pending' or d.context_rev is distinct from p_context then return; end if;
  end if;
  perform public.drop_stale_reservation(p_conversation,p_context);
  perform set_config('skedix.message_rpc','on',true);
  -- "failed" means that it certainly was not sent: the same intent may be tried again, as a new attempt.
  select * into was from public.outbound_actions where idempotency_key=p_key for no key update;
  if found then
    if was.status<>'failed' or was.workspace_id<>p_workspace or was.conversation_id<>p_conversation
      or exists(select 1 from public.outbound_actions where conversation_id=p_conversation and status in ('sending','unknown')) then return; end if;
    return query update public.outbound_actions set status='sending',attempts=attempts+1,text=p_text,message_id=p_message,draft_id=p_draft,kind=p_kind,target_id=v.thread_key,
      actor_user_id=p_actor,created_by=p_creator,approved_by=p_approver,approval_id=p_approval,follow_up=coalesce(p_follow,false),resolved_by=null,error=null,
      started_at=now(),finished_at=null,finalized_at=null,external_id=null,dispatch_started_at=null,redacted_at=null,connection_rev=p_connection,context_rev=p_context
      where id=was.id returning *;
    return;
  end if;
  return query insert into public.outbound_actions(workspace_id,channel_id,conversation_id,message_id,draft_id,kind,idempotency_key,text,target_id,status,actor_user_id,created_by,approved_by,approval_id,follow_up,connection_rev,context_rev)
    values(p_workspace,p_channel,p_conversation,p_message,p_draft,p_kind,p_key,p_text,v.thread_key,'sending',p_actor,p_creator,p_approver,p_approval,coalesce(p_follow,false),p_connection,p_context)
    on conflict do nothing returning *;
end;
$$;

-- The last word before the platform is called, given once. After it commits a request may be on its way,
-- and no database can take that back.
create or replace function public.permit_message_reply(p_workspace uuid, p_channel uuid, p_action uuid)
returns boolean language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare a outbound_actions; m messages; d drafts;
begin
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then return false; end if;
  select * into a from public.outbound_actions where id=p_action and workspace_id=p_workspace and channel_id=p_channel;
  if not found or a.status<>'sending' or a.redacted_at is not null or a.dispatch_started_at is not null or a.connection_rev is null or a.context_rev is null then return false; end if;
  if public.message_work_state(p_workspace,p_channel,a.conversation_id,a.message_id,a.connection_rev,a.context_rev,a.follow_up)<>'ready' then return false; end if;
  select * into m from public.messages where id=a.message_id;
  if m.created_at<=now()-interval '24 hours' then return false; end if;
  if not a.follow_up and exists(select 1 from public.outbound_actions where conversation_id=a.conversation_id and message_id=a.message_id and status='sent' and id<>a.id) then return false; end if;
  if a.approval_id is not null and not public.message_approval_covers(p_workspace,a.conversation_id,a.message_id,a.draft_id,a.context_rev,a.approval_id,a.text) then return false; end if;
  if a.draft_id is not null then
    select * into d from public.drafts where id=a.draft_id and conversation_id=a.conversation_id for no key update;
    if not found or d.status<>'pending' or d.context_rev is distinct from a.context_rev then return false; end if;
  end if;
  perform set_config('skedix.message_rpc','on',true);
  update public.outbound_actions set dispatch_started_at=now() where id=a.id and status='sending' and dispatch_started_at is null and redacted_at is null;
  return found;
end;
$$;

-- Gives a reservation back that never got a permit: it certainly was not sent.
create or replace function public.abandon_message_reply(p_workspace uuid, p_channel uuid, p_action uuid)
returns boolean language plpgsql set search_path = public set lock_timeout = '5s' as $$
begin
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then return false; end if;
  perform set_config('skedix.message_rpc','on',true);
  update public.outbound_actions set status='failed',text='',redacted_at=coalesce(redacted_at,now()),error='dispatch not permitted',finished_at=now()
    where id=p_action and workspace_id=p_workspace and channel_id=p_channel and status='sending' and context_rev is not null and dispatch_started_at is null;
  return found;
end;
$$;

-- What is true of the reply once the platform has it: the message, the draft, the approval, the chat and the
-- log, all or nothing. For the functions below, which hold the locks. The words of an erased context are not written anywhere.
create or replace function public.finish_message_reply(a public.outbound_actions, v public.conversations, p_reason text)
returns void language plpgsql set search_path = public as $$
declare erased boolean; target messages; at timestamptz; ext text := coalesce(a.external_id,'manual:'||a.id);
begin
  select * into target from public.messages where id=a.message_id;
  -- A changed context is no sign of erasure: only a tombstone or a notice for this chat is.
  erased := a.redacted_at is not null or target.deleted_at is not null
    or exists(select 1 from public.message_tombstones t where t.channel_id=a.channel_id and t.external_id in (a.external_id,target.external_id))
    or exists(select 1 from public.pending_message_deletions p where p.channel_id=a.channel_id and p.contact_id=v.thread_key
      and (p.external_id=a.external_id or exists(select 1 from public.messages m where m.conversation_id=v.id and m.external_id=p.external_id)));
  if erased then
    update public.outbound_actions set text='',redacted_at=coalesce(redacted_at,now()),finalized_at=now() where id=a.id;
    update public.drafts set text='',final_text=null,error=null,sent_external_id=a.external_id,status='sent',decided_at=now() where id=a.draft_id and conversation_id=v.id;
    update public.approval_requests set input='{}'::jsonb,content=null,reason='message deleted',risk_reasons='[]'::jsonb,error=null,note='message deleted; review required',
      status=case when status in ('approved','execution_failed') and execution_started_at is not null then 'executed' when status in ('pending','approved') then 'cancelled' else status end,
      executed_at=case when execution_started_at is not null then coalesce(executed_at,now()) else executed_at end
      where workspace_id=a.workspace_id and conversation_id=v.id and (id=a.approval_id or draft_id=a.draft_id);
  else
    -- When it was sent, not when that was written down; and after what it answers, whatever the platform's clock says.
    at := greatest(coalesce(a.dispatch_started_at,a.started_at),target.created_at+interval '1 millisecond');
    insert into public.messages(conversation_id,workspace_id,direction,sent_by,external_id,text,created_at)
      values(v.id,a.workspace_id,'out',case when a.kind='owner_reply' then 'owner' else 'agent' end,ext,a.text,at)
      on conflict (conversation_id,external_id) where external_id is not null do nothing;
    update public.drafts set status='sent',final_text=a.text,error=null,sent_external_id=a.external_id,decided_at=now() where id=a.draft_id and conversation_id=v.id and text<>'';
    update public.approval_requests set status='executed',executed_at=coalesce(executed_at,now()),error=null,error_code=null
      where workspace_id=a.workspace_id and conversation_id=v.id and (id=a.approval_id or draft_id=a.draft_id)
        and execution_started_at is not null and (status='approved' or (status='execution_failed' and error_code='unknown_outcome'));
    -- The person wrote again since: their message decides the state of the chat, not this reply.
    if not exists(select 1 from public.messages n where n.conversation_id=v.id and n.direction='in' and n.deleted_at is null and n.id<>target.id and n.created_at>target.created_at) then
      update public.conversations set status=case when a.kind='owner_reply' then 'replied' else 'auto_replied' end,error=null,
        decision_reason=coalesce(p_reason,decision_reason),last_message_at=greatest(last_message_at,at),last_message_text=a.text where id=v.id;
    end if;
    update public.outbound_actions set finalized_at=now() where id=a.id;
  end if;
  insert into public.action_log(id,brand_id,workspace_id,kind,ref_id,detail)
    select a.id,w.slug,a.workspace_id,a.kind,v.id,jsonb_build_object('platform',v.platform,'kind',v.kind,'actor',a.actor_user_id,'created_by',a.created_by,'approved_by',a.approved_by,'draft',a.draft_id)
      || case when erased then '{"redacted":true}'::jsonb else jsonb_build_object('text',a.text) end
    from public.workspaces w where w.id=a.workspace_id on conflict do nothing;
end;
$$;

-- How a permitted attempt ended. False: it was written down before, or never had a permit.
create or replace function public.record_versioned_message_outcome(
  p_workspace uuid, p_channel uuid, p_action uuid, p_status text, p_external_id text, p_reason text default null, p_error text default null
) returns boolean language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare a outbound_actions; v conversations;
begin
  if p_status is null or p_status not in ('sent','failed','unknown') or
    (p_status='sent' and (p_external_id is null or length(p_external_id) not between 1 and 1000 or p_external_id<>btrim(p_external_id) or p_external_id~'[[:cntrl:]]')) or
    (p_status<>'sent' and p_external_id is not null) then raise exception 'invalid reply outcome' using errcode='22023'; end if;
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then return false; end if;
  select c.* into v from public.conversations c join public.outbound_actions o on o.conversation_id=c.id
    where o.id=p_action and c.workspace_id=p_workspace and c.channel_id=p_channel and c.kind='message' for no key update of c;
  if not found then return false; end if;
  select * into a from public.outbound_actions where id=p_action and workspace_id=p_workspace and channel_id=p_channel for no key update;
  -- 'unknown' too: a page that moved meanwhile marks what is on its way so, and then we do hear back.
  if not found or a.dispatch_started_at is null or a.context_rev is null or not (a.status='sending' or (a.status='unknown' and p_status='sent' and a.resolved_by is null)) then return false; end if;
  perform set_config('skedix.message_rpc','on',true);
  update public.outbound_actions set status=p_status,external_id=p_external_id,finished_at=now(),error=case when p_status='sent' or redacted_at is not null then null else left(p_error,1000) end
    where id=a.id returning * into a;
  if p_status='sent' then perform public.finish_message_reply(a,v,p_reason);
  elsif p_status='unknown' then update public.conversations set status='needs_owner',error=null,decision_reason=coalesce(p_reason,decision_reason) where id=v.id;
  else
    -- The words stay in the draft, as the person left them, to be sent again.
    update public.drafts set final_text=a.text,error=left(p_error,1000) where id=a.draft_id and status='pending' and a.redacted_at is null;
  end if;
  return true;
end;
$$;

-- An outcome nobody knew is settled: the reply was found on the platform, or a person says what they see there.
create or replace function public.resolve_message_reply(
  p_workspace uuid, p_channel uuid, p_action uuid, p_status text, p_external_id text, p_actor uuid, p_reason text default null
) returns boolean language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare a outbound_actions; v conversations; erased boolean;
begin
  if p_status is null or p_status not in ('sent','failed') or (p_status='failed' and p_external_id is not null) then raise exception 'invalid reply resolution' using errcode='22023'; end if;
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then return false; end if;
  select c.* into v from public.conversations c join public.outbound_actions o on o.conversation_id=c.id
    where o.id=p_action and c.workspace_id=p_workspace and c.channel_id=p_channel and c.kind='message' for no key update of c;
  if not found then return false; end if;
  select * into a from public.outbound_actions where id=p_action and workspace_id=p_workspace and channel_id=p_channel for no key update;
  if not found or a.status<>'unknown' or a.context_rev is null then return false; end if;
  perform set_config('skedix.message_rpc','on',true);
  update public.outbound_actions set status=p_status,external_id=p_external_id,resolved_by=p_actor,finished_at=coalesce(finished_at,now()),
    error=case when p_status='sent' then null else 'a person confirmed it was not posted' end where id=a.id returning * into a;
  if p_status='sent' then perform public.finish_message_reply(a,v,null);
  else
    update public.approval_requests set error_code='not_posted',error='a person confirmed it was not posted'
      where workspace_id=p_workspace and conversation_id=v.id and (id=a.approval_id or draft_id=a.draft_id) and status='execution_failed' and error_code='unknown_outcome';
    erased := a.redacted_at is not null;
    update public.conversations set status=case when erased then 'needs_owner' else 'pending_approval' end,decision_reason=coalesce(p_reason,decision_reason)
      where id=v.id and status='needs_owner';
  end if;
  return true;
end;
$$;

-- The account's own message arrived (its echo, or one written in the Meta apps). It closes the chat and ends what
-- waits there, unless the person wrote after it; an old one that arrives late changes nothing.
create or replace function public.settle_message_echo(p_workspace uuid, p_channel uuid, p_conversation uuid, p_message uuid)
returns boolean language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare v conversations; m messages;
begin
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then return false; end if;
  select * into v from public.conversations where id=p_conversation and channel_id=p_channel and workspace_id=p_workspace and kind='message' for no key update;
  if not found then return false; end if;
  select * into m from public.messages where id=p_message and conversation_id=v.id and direction='out';
  if not found or m.deleted_at is not null then return false; end if;
  if exists(select 1 from public.messages n where n.conversation_id=v.id and n.deleted_at is null and n.id<>m.id and n.created_at>m.created_at) then return false; end if;
  update public.approval_requests set status='cancelled',note='the conversation was answered or closed'
    where conversation_id=v.id and status in ('pending','approved') and execution_started_at is null and draft_id in (select id from public.drafts where conversation_id=v.id and status='pending');
  -- The draft of a reply that is on its way is that reply's: its own outcome ends it.
  update public.drafts d set status='rejected',decided_at=now() where d.conversation_id=v.id and d.status='pending'
    and not exists(select 1 from public.outbound_actions o where o.draft_id=d.id and o.status in ('sending','unknown'));
  update public.conversations set last_message_at=greatest(last_message_at,m.created_at),last_message_text=m.text,
    status=case when exists(select 1 from public.outbound_actions o where o.conversation_id=v.id and o.status='unknown') then status else 'replied' end where id=v.id;
  return true;
end;
$$;

-- ---------- Messages that come late ----------

-- Set: this message was read back from the platform (message_recovery.sql), and no webhook has brought it yet.
alter table public.messages add column if not exists recovered_at timestamptz;

-- What was prepared before the chat changed is no longer good for it. A reply that is on its way keeps its draft.
create or replace function public.set_aside_message_drafts(p_conversation uuid, p_note text) returns void language plpgsql set search_path = public as $$
begin
  perform set_config('skedix.message_rpc','on',true);
  update public.approval_requests set status='cancelled',note=p_note
    where conversation_id=p_conversation and status in ('pending','approved') and execution_started_at is null;
  update public.drafts d set status='rejected',decided_at=now() where d.conversation_id=p_conversation and d.status='pending'
    and not exists(select 1 from public.outbound_actions o where o.draft_id=d.id and o.status in ('sending','unknown'));
end;
$$;

-- A customer's message, as the platform just delivered it. {"outcome", "message"}:
--   stored   the last word in the chat: work on it
--   late     older than what is there already: kept, but nothing is opened again and nobody works on it by itself
--   adopted  recovery had stored it first, and the chat is still as recovery left it: work on it. True once, for one caller
--   known    here already, or adopted where a person or something newer has the chat: nothing to do
create or replace function public.record_versioned_inbound_message(
  p_workspace uuid, p_channel uuid, p_conversation uuid, p_external_id text, p_text text, p_author text, p_created_at timestamptz, p_reason text default null
) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare c channels; v conversations; m messages; latest timestamptz; late boolean;
begin
  select * into c from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  if not found then raise exception 'invalid message channel' using errcode='SK004'; end if;
  select * into v from public.conversations where id=p_conversation and channel_id=p_channel and workspace_id=p_workspace and kind='message' for no key update;
  if not found then raise exception 'invalid message ownership' using errcode='SK004'; end if;
  select max(created_at) into latest from public.messages where conversation_id=v.id and deleted_at is null;
  insert into public.messages(conversation_id,workspace_id,direction,sent_by,external_id,text,author_name,created_at)
    values(v.id,p_workspace,'in','contact',p_external_id,p_text,p_author,p_created_at)
    on conflict (conversation_id,external_id) where external_id is not null do nothing returning * into m;
  if m.id is not null then
    -- At the same moment as the last one the order is unknown: that is no reason to open a finished chat either.
    late := latest is not null and (p_created_at<latest or (p_created_at=latest and v.status in ('replied','auto_replied','done','ignored')));
    if not late then
      update public.conversations set status='new',error=null,decision_reason=p_reason,last_message_text=p_text,
        last_message_at=greatest(last_message_at,p_created_at),last_inbound_at=greatest(last_inbound_at,p_created_at) where id=v.id;
      return jsonb_build_object('outcome','stored','message',to_jsonb(m));
    end if;
    perform public.set_aside_message_drafts(v.id,'an older message arrived');
    update public.conversations set last_inbound_at=greatest(last_inbound_at,p_created_at),
      status=case when status='pending_approval' then 'needs_owner' else status end,
      decision_reason=case when status='pending_approval' then 'an older message arrived; review conversation' else decision_reason end where id=v.id;
    return jsonb_build_object('outcome','late','message',to_jsonb(m));
  end if;

  update public.messages set recovered_at=null,text=p_text,author_name=coalesce(p_author,author_name)
    where conversation_id=v.id and external_id=p_external_id and direction='in' and deleted_at is null and recovered_at is not null
      and abs(extract(epoch from created_at-p_created_at))<2 returning * into m; -- the platform's list has whole seconds
  if m.id is null then return '{"outcome":"known"}'::jsonb; end if;
  -- Is there still something to do, and is it still ours to do? The agent asks again for itself before each step.
  if c.status='active' and c.moved_at is null and v.status='needs_owner' and v.decision_reason='message recovered; review conversation'
    and p_created_at>now()-interval '24 hours' and p_created_at<=now()+interval '1 day'
    and not exists(select 1 from public.messages n where n.conversation_id=v.id and n.id<>m.id and n.deleted_at is null and n.created_at>=m.created_at)
    and not exists(select 1 from public.pending_message_deletions where channel_id=c.id and workspace_id=p_workspace and contact_id=v.thread_key)
    and not exists(select 1 from public.drafts where conversation_id=v.id and status='pending')
    and not exists(select 1 from public.outbound_actions where conversation_id=v.id and status in ('sending','unknown')) then
    update public.conversations set status='new',error=null,decision_reason=p_reason,last_message_text=p_text where id=v.id;
    return jsonb_build_object('outcome','adopted','message',to_jsonb(m));
  end if;
  return '{"outcome":"known"}'::jsonb;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'set_aside_message_drafts(uuid,text)','record_versioned_inbound_message(uuid,uuid,uuid,text,text,text,timestamptz,text)',
    'message_work_state(uuid,uuid,uuid,uuid,bigint,bigint,boolean)','message_context_current(uuid,uuid,uuid,uuid,bigint,bigint,boolean)',
    'read_message_work_context(uuid,uuid,uuid,uuid,bigint,integer,boolean)','save_versioned_message_draft(uuid,uuid,uuid,uuid,bigint,bigint,text,text,real,jsonb,boolean)',
    'patch_versioned_message_conversation(uuid,uuid,uuid,uuid,bigint,bigint,jsonb,boolean)','save_versioned_message_approval(uuid,uuid,uuid,uuid,bigint,bigint,uuid,jsonb,boolean)','message_approval_covers(uuid,uuid,uuid,uuid,bigint,uuid,text)',
    'claim_message_reply(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid,uuid,uuid,uuid,boolean)','drop_stale_reservation(uuid,bigint)','permit_message_reply(uuid,uuid,uuid)','abandon_message_reply(uuid,uuid,uuid)',
    'finish_message_reply(outbound_actions,conversations,text)',
    'record_versioned_message_outcome(uuid,uuid,uuid,text,text,text,text)','resolve_message_reply(uuid,uuid,uuid,text,text,uuid,text)','settle_message_echo(uuid,uuid,uuid,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;
commit;
notify pgrst, 'reload schema';

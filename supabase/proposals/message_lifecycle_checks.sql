-- Disposable PostgreSQL only, after message_lifecycle.sql and message_lifecycle_work.sql (with or without _enforce): never on production.
-- One connection, everything rolled back. What happens at the same moment is tested in tests/message-lifecycle-runtime.test.ts.
begin;
-- Both steps at once, for these checks. The app commits the notice first.
create function pg_temp.stage_message_deletion(w uuid,c uuid,rev bigint,mid text,contact text,dir text,at timestamptz) returns integer language plpgsql set search_path = public as $$
begin perform register_message_deletion(w,c,mid,contact,dir,at); return apply_message_deletion(w,c,mid); end; $$;
create function pg_temp.message_draft_current(w uuid,c uuid,rev bigint,d uuid) returns boolean language sql set search_path = public as $$
  select exists(select 1 from drafts x where x.id=d and x.status='pending' and x.context_rev is not null and message_context_current(w,c,x.conversation_id,x.message_id,rev,x.context_rev)) $$;
do $$
declare
  w1 uuid; w2 uuid; c1 uuid; c2 uuid; v1 uuid; v2 uuid; m1 uuid; m2 uuid; d1 uuid; d2 uuid; a1 uuid; e1 uuid;
  stamp timestamptz := now()-interval '1 hour'; rev bigint;
begin
  perform set_config('skedix.message_rpc','on',true); -- the fixtures below are written directly
  insert into workspaces(slug,name) values('test-lifecycle-'||substr(gen_random_uuid()::text,1,8),'Synthetic A') returning id into w1;
  insert into workspaces(slug,name) values('test-lifecycle-'||substr(gen_random_uuid()::text,1,8),'Synthetic B') returning id into w2;
  insert into channels(workspace_id,platform,external_id,page_id,name) values(w1,'instagram','SYNTH-A-'||w1,'PAGE-A','Synthetic A') returning id,connection_rev into c1,rev;
  insert into channels(workspace_id,platform,external_id,page_id,name) values(w2,'instagram','SYNTH-B-'||w2,'PAGE-B','Synthetic B') returning id into c2;
  insert into conversations(workspace_id,channel_id,platform,kind,thread_key,status,last_message_at,last_inbound_at,last_message_text)
    values(w1,c1,'instagram','message','CONTACT','pending_approval',stamp,stamp,'synthetic original') returning id into v1;
  insert into conversations(workspace_id,channel_id,platform,kind,thread_key,status,last_message_at,last_inbound_at,last_message_text)
    values(w2,c2,'instagram','message','CONTACT','replied',stamp,stamp,'other workspace') returning id into v2;
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
    values(v1,w1,'in','MID','synthetic original',stamp) returning id into m1;
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
    values(v2,w2,'in','MID','other workspace',stamp) returning id into m2;
  insert into drafts(conversation_id,message_id,text,context_rev)
    values(v1,m1,'synthetic draft',(select context_rev from conversations where id=v1)) returning id into d1;
  if not pg_temp.message_draft_current(w1,c1,rev,d1) then raise exception 'fresh draft refused'; end if;
  insert into approval_requests(workspace_id,conversation_id,message_id,draft_id,tool,input,content,fingerprint,reason,risk,permissions,expires_at)
    values(w1,v1,m1,d1,'reply','{"text":"synthetic draft"}','synthetic draft','synthetic','synthetic','low','{}',now()+interval '1 hour') returning id into a1;
  insert into inbound_events(workspace_id,channel_id,platform,type,external_id,source,event,raw,conversation_id,message_id)
    values(w1,c1,'instagram','message','MID','webhook','{"threadKey":"CONTACT","direction":"in","content":"synthetic original"}','{"message":"synthetic original"}',v1,m1) returning id into e1;
  -- wrong workspace, wrong thread and wrong direction must not erase a row
  begin perform pg_temp.stage_message_deletion(w2,c1,rev,'MID','CONTACT','in',now()); raise exception 'wrong workspace accepted'; exception when sqlstate 'SK004' then null; end;
  begin perform pg_temp.stage_message_deletion(w1,c1,rev,'MID','OTHER','in',now()); raise exception 'wrong contact accepted'; exception when sqlstate 'SK004' then null; end;
  begin perform pg_temp.stage_message_deletion(w1,c1,rev,'MID','CONTACT','out',now()); raise exception 'wrong direction accepted'; exception when sqlstate 'SK004' then null; end;
  if exists(select 1 from message_tombstones where channel_id=c1) then raise exception 'failed deletion mutated ledger'; end if;
  if pg_temp.stage_message_deletion(w1,c1,rev,'MID','CONTACT','in',now())<>1 then raise exception 'deletion did not scrub message'; end if;
  if pg_temp.message_draft_current(w1,c1,rev,d1) then raise exception 'deleted draft accepted'; end if;
  if not exists(select 1 from messages where id=m1 and text='' and deleted_at is not null) then raise exception 'message not scrubbed'; end if;
  if not exists(select 1 from messages where id=m2 and text='other workspace' and deleted_at is null) then raise exception 'workspace isolation broken'; end if;
  if not exists(select 1 from drafts where id=d1 and status='rejected' and text='' and final_text is null) then raise exception 'draft not invalidated'; end if;
  if not exists(select 1 from approval_requests where id=a1 and status='cancelled' and input='{}'::jsonb and content is null) then raise exception 'approval not invalidated'; end if;
  if not exists(select 1 from inbound_events where id=e1 and raw is null and event='{}'::jsonb and status='processed' and not retryable) then raise exception 'event not scrubbed'; end if;
  if not exists(select 1 from conversations where id=v1 and status='needs_owner' and last_message_at=stamp and last_inbound_at is null and last_message_text is null) then raise exception 'conversation state incorrect'; end if;
  -- Replay cannot restore the stored body or rekey away from the deletion guard.
  begin update messages set text='synthetic restored' where id=m1; raise exception 'restored text accepted'; exception when sqlstate 'SK005' then null; end;
  begin update messages set external_id=null where id=m1; raise exception 'rekey accepted'; exception when sqlstate 'SK005' then null; end;
  begin update inbound_events set raw='{"text":"synthetic restored"}' where id=e1; raise exception 'restored raw accepted'; exception when sqlstate 'SK005' then null; end;
  -- Duplicate does not wipe new unrelated work.
  insert into drafts(conversation_id,text) values(v1,'new synthetic work') returning id into d2;
  if pg_temp.stage_message_deletion(w1,c1,rev,'MID','CONTACT','in',now())<>0 then raise exception 'duplicate not idempotent'; end if;
  if not exists(select 1 from drafts where id=d2 and status='pending' and text='new synthetic work') then raise exception 'duplicate invalidated later work'; end if;
  if pg_temp.message_draft_current(w1,c1,rev,d2) then raise exception 'legacy draft accepted'; end if;
  -- Revision changes on a historical insert even when timestamps do not advance.
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
    values(v1,w1,'in','FRESH','synthetic newer',stamp+interval '1 minute') returning id into m1;
  update drafts set message_id=m1,context_rev=(select context_rev from conversations where id=v1) where id=d2;
  if not pg_temp.message_draft_current(w1,c1,rev,d2) then raise exception 'fresh revision refused'; end if;
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
    values(v1,w1,'in','OLD','synthetic older',stamp-interval '1 minute');
  if pg_temp.message_draft_current(w1,c1,rev,d2) then raise exception 'stale revision accepted'; end if;
  -- Delete before delivery, then refuse both event and message storage.
  perform pg_temp.stage_message_deletion(w1,c1,rev,'FUTURE-MID','CONTACT','in',now());
  begin insert into messages(conversation_id,workspace_id,direction,external_id,text) values(v1,w1,'in','FUTURE-MID','synthetic late arrival'); raise exception 'late message accepted'; exception when sqlstate 'SK005' then null; end;
  begin insert into inbound_events(workspace_id,channel_id,platform,type,external_id,source,event,raw)
    values(w1,c1,'instagram','message','FUTURE-MID','webhook','{}','{"text":"synthetic late arrival"}'); raise exception 'late event accepted'; exception when sqlstate 'SK005' then null; end;
  -- A disconnect and reconnect changes the generation, even if same workspace/channel ID.
  update channels set status='disconnected' where id=c1;
  update channels set status='active' where id=c1;
  if (select connection_rev from channels where id=c1)<>rev+2 then raise exception 'connection revision not advanced'; end if;
  if register_message_deletion(w1,c1,'STALE','CONTACT','in',now())<>'registered' then raise exception 'verified deletion after reconnect refused'; end if;
  perform apply_message_deletion(w1,c1,'STALE');
  if register_message_deletion(w1,c1,'STALE','CONTACT','in',now())<>'already_applied' then raise exception 'completed deletion not recognized'; end if;
  if has_table_privilege('anon','public.message_tombstones','SELECT') or has_table_privilege('authenticated','public.message_tombstones','INSERT') then raise exception 'browser privileges'; end if;
  if has_function_privilege('anon','public.apply_message_deletion(uuid,uuid,text)','EXECUTE') or has_function_privilege('authenticated','public.register_message_deletion(uuid,uuid,text,text,text,timestamptz)','EXECUTE') then raise exception 'browser RPC access'; end if;
end;
$$;
rollback;

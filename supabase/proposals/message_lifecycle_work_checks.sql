-- Disposable PostgreSQL ONLY, after message_lifecycle.sql and message_lifecycle_work.sql (with or without _enforce).
-- These are single-session regression checks, not a substitute for concurrent tests.
begin;
do $$
declare w uuid; c uuid; v uuid; m uuid; n uuid; d uuid; a uuid; e uuid; appr uuid; j uuid; l uuid; rev bigint; cr bigint;
  stamp timestamptz:=now()-interval '1 hour'; snap jsonb;
begin
  perform set_config('skedix.message_rpc','on',true); -- the fixtures below are written directly
  insert into workspaces(slug,name) values('test-work-'||substr(gen_random_uuid()::text,1,8),'Synthetic') returning id into w;
  insert into channels(workspace_id,platform,external_id,page_id,name) values(w,'instagram','SYNTH-'||w,'PAGE','Synthetic') returning id,connection_rev into c,cr;
  insert into conversations(workspace_id,channel_id,platform,kind,thread_key,status,last_message_at,last_inbound_at,last_message_text)
    values(w,c,'instagram','message','CONTACT','needs_owner',stamp,stamp,'marker original') returning id into v;
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at) values(v,w,'in','MID','marker original',stamp) returning id into m;
  insert into inbound_events(workspace_id,channel_id,platform,type,external_id,source,event,raw,conversation_id,message_id)
    values(w,c,'instagram','message','MID','webhook','{"threadKey":"CONTACT","direction":"in","content":"marker original"}','{"text":"marker original"}',v,m) returning id into e;
  snap:=read_message_work_context(w,c,v,m,cr,20);
  if snap->>'state'<>'ready' or snap->>'targetId'<>m::text then raise exception 'missing current context'; end if;
  rev:=(snap->>'contextRevision')::bigint;
  if not patch_versioned_message_conversation(w,c,v,m,cr,rev,'{"category":"question","error":null}') or patch_versioned_message_conversation(w,c,v,m,cr+1,rev,'{"category":"stale"}')
    or (select category from conversations where id=v)<>'question' then raise exception 'chat change not bound to its context'; end if;
  select id into d from save_versioned_message_draft(w,c,v,m,cr,rev,'marker draft','synthetic',1,null);
  if d is null then raise exception 'valid draft refused'; end if;
  select id into appr from save_versioned_message_approval(w,c,v,m,cr,rev,d,jsonb_build_object('tool','reply','input',jsonb_build_object('text','marker draft'),'content','marker draft','fingerprint','synthetic','reason','synthetic','risk','low','permissions','[]'::jsonb,'expires_at',now()+interval '1 hour'));
  if appr is null then raise exception 'valid approval refused'; end if;
  select id into a from claim_message_reply(w,c,v,m,cr,rev,'auto_reply','test:'||v,'marker reply',null);
  if a is null then raise exception 'valid reservation refused'; end if;
  insert into action_log(brand_id,workspace_id,kind,ref_id,detail) values('synthetic',w,'auto_reply',v,'{"text":"marker reply"}') returning id into l;
  insert into jobs(workspace_id,type,payload,dedupe_key,max_attempts) values(w,'send_notification',jsonb_build_object('conversationId',v),'test:'||v,1) returning id into j;
  if register_message_deletion(w,c,'MID','CONTACT','in',now())<>'registered' then raise exception 'notice not registered'; end if;
  if register_message_deletion(w,c,'MID','CONTACT','in',now())<>'already_pending' then raise exception 'duplicate pending not recognized'; end if;
  if permit_message_reply(w,c,a) then raise exception 'permit after registered deletion'; end if;
  if patch_versioned_message_conversation(w,c,v,m,cr,rev,'{"category":"stale"}') then raise exception 'chat changed after registered deletion'; end if;
  if read_message_work_context(w,c,v,m,cr,20)->>'state'='ready' then raise exception 'context read after registered deletion'; end if;
  if exists(select 1 from save_versioned_message_draft(w,c,v,m,cr,rev,'marker stale','synthetic',1,null)) then raise exception 'stale draft saved'; end if;
  if apply_message_deletion(w,c,'MID')<>1 then raise exception 'registered deletion not applied'; end if;
  if exists(select 1 from pending_message_deletions where channel_id=c) then raise exception 'pending routing not removed'; end if;
  if not exists(select 1 from outbound_actions where id=a and status='failed' and text='' and redacted_at is not null) then raise exception 'unpermitted reservation not scrubbed'; end if;
  if not exists(select 1 from action_log where id=l and detail='{"redacted":true}'::jsonb) then raise exception 'audit text not scrubbed'; end if;
  if not exists(select 1 from jobs where id=j and status='cancelled') then raise exception 'notice not cancelled'; end if;
  update inbound_events set status='failed',error='stale outcome' where id=e;
  if not exists(select 1 from inbound_events where id=e and status='processed' and result='message deleted' and error is null and raw is null) then raise exception 'stale event outcome restored'; end if;
  if exists(select 1 from claim_message_reply(w,c,v,m,cr,rev,'owner_reply','stale:'||v,'marker stale',d)) then raise exception 'deleted target claimed'; end if;
  -- A later fresh context can proceed, with exactly one permit. Once permitted the outcome
  -- may be in flight, so erasure must preserve the fact and never restore the words.
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at) values(v,w,'in','NEXT','marker next',stamp+interval '1 minute') returning id into n;
  select context_rev into rev from conversations where id=v;
  select id into a from claim_message_reply(w,c,v,n,cr,rev,'auto_reply','next:'||v,'marker next reply',null);
  if a is null or not permit_message_reply(w,c,a) then raise exception 'fresh reply refused'; end if;
  if permit_message_reply(w,c,a) then raise exception 'duplicate dispatch permit'; end if;
  if abandon_message_reply(w,c,a) then raise exception 'permitted attempt incorrectly abandoned'; end if;
  perform register_message_deletion(w,c,'NEXT','CONTACT','in',now());
  perform apply_message_deletion(w,c,'NEXT');
  if not record_versioned_message_outcome(w,c,a,'sent','SYNTH-OUT') then raise exception 'known external fact lost'; end if;
  if not exists(select 1 from outbound_actions where id=a and status='sent' and external_id='SYNTH-OUT' and text='' and redacted_at is not null) then raise exception 'stale reply restored'; end if;
  -- Latest surviving inbound is eligible even if a newer row was erased.
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at) values(v,w,'in','OLDER','surviving content',stamp+interval '2 minutes') returning id into m;
  insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at) values(v,w,'in','NEWEST','removed content',stamp+interval '3 minutes');
  perform register_message_deletion(w,c,'NEWEST','CONTACT','in',now()); perform apply_message_deletion(w,c,'NEWEST');
  select context_rev into rev from conversations where id=v;
  if not message_context_current(w,c,v,m,cr,rev) then raise exception 'surviving inbound not current'; end if;
  if (select last_message_text from conversations where id=v) is distinct from 'surviving content' then raise exception 'surviving preview missing'; end if;
  -- Verified erasure remains routable after disconnect; the send generation is separate.
  update channels set status='disconnected' where id=c;
  if register_message_deletion(w,c,'OLDER','CONTACT','in',now())<>'registered' then raise exception 'disconnected erasure refused'; end if;
  perform apply_message_deletion(w,c,'OLDER');
  if has_function_privilege('anon','public.permit_message_reply(uuid,uuid,uuid)','execute') or has_function_privilege('authenticated','public.register_message_deletion(uuid,uuid,text,text,text,timestamptz)','execute') then raise exception 'public access'; end if;
end;
$$;
-- V3: a clean send must keep its text and outcome even when the context moves.
-- Each scenario starts with an independent thread. No actual platform call is made.
do $$
declare w uuid; c uuid; v uuid; m uuid; d uuid; a uuid; q uuid; rev bigint; cr bigint;
  other_v uuid; other_m uuid; assignment uuid; audit_id uuid; scenario text; marker text;
  stamp timestamptz:=now()-interval '1 hour';
begin
  perform set_config('skedix.message_rpc','on',true); -- the fixtures below are written directly
  insert into workspaces(slug,name) values('test-v3-'||substr(gen_random_uuid()::text,1,8),'Synthetic') returning id into w;
  insert into channels(workspace_id,platform,external_id,page_id,name) values(w,'instagram','SYNTH-'||w,'PAGE','Synthetic') returning id into c;
  foreach scenario in array array['clean','echo-first','new-inbound','token-refresh','other-thread-deletion'] loop
    marker:='synthetic reply '||scenario;
    select connection_rev into cr from channels where id=c;
    insert into conversations(workspace_id,channel_id,platform,kind,thread_key,status,last_message_at,last_inbound_at,last_message_text)
      values(w,c,'instagram','message','CONTACT-'||scenario,'needs_owner',stamp,stamp,'synthetic inbound') returning id into v;
    insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
      values(v,w,'in','MID-'||scenario,'synthetic inbound',stamp) returning id into m;
    select context_rev into rev from conversations where id=v;
    select id into d from save_versioned_message_draft(w,c,v,m,cr,rev,marker,'synthetic',1,null);
    select id into q from save_versioned_message_approval(w,c,v,m,cr,rev,d,jsonb_build_object('tool','reply','input',jsonb_build_object('text',marker),'content',marker,'fingerprint','synthetic','reason','synthetic','risk','low','permissions','[]'::jsonb,'expires_at',now()+interval '1 hour'));
    update approval_requests set status='approved',execution_started_at=now() where id=q;
    select id into a from claim_message_reply(w,c,v,m,cr,rev,'owner_reply','v3:'||v,marker,d,null,null,gen_random_uuid(),q);
    if a is null or not permit_message_reply(w,c,a) then raise exception 'V3 reservation refused: %',scenario; end if;
    if scenario='echo-first' then
      insert into messages(conversation_id,workspace_id,direction,sent_by,external_id,text,created_at)
        values(v,w,'out','owner','OUT-'||scenario,marker,stamp+interval '1 minute');
    elsif scenario='new-inbound' then
      insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
        values(v,w,'in','NEW-'||scenario,'newer inbound',stamp+interval '1 minute');
      update conversations set status='new',last_message_text='newer inbound' where id=v;
    elsif scenario='token-refresh' then
      update channels set access_token='synthetic-refresh' where id=c;
    elsif scenario='other-thread-deletion' then
      insert into conversations(workspace_id,channel_id,platform,kind,thread_key,status)
        values(w,c,'instagram','message','OTHER-CONTACT','new') returning id into other_v;
      insert into messages(conversation_id,workspace_id,direction,external_id,text,created_at)
        values(other_v,w,'in','OTHER-MID','unrelated content',stamp) returning id into other_m;
      perform register_message_deletion(w,c,'OTHER-MID','OTHER-CONTACT','in',now());
    end if;
    if not record_versioned_message_outcome(w,c,a,'sent','OUT-'||scenario) then raise exception 'V3 outcome refused: %',scenario; end if;
    if not exists(select 1 from outbound_actions where id=a and status='sent' and text=marker and redacted_at is null) then raise exception 'V3 normal action redacted: %',scenario; end if;
    if not exists(select 1 from drafts where id=d and status='sent' and text=marker and final_text=marker and sent_external_id='OUT-'||scenario) then raise exception 'V3 normal draft lost: %',scenario; end if;
    if not exists(select 1 from approval_requests where id=q and status='executed' and content=marker) then raise exception 'V3 approval outcome lost: %',scenario; end if;
    if scenario='clean' and (select status from conversations where id=v)<>'replied' then raise exception 'V3 clean send did not settle chat'; end if;
    if scenario='new-inbound' and not exists(select 1 from conversations where id=v and status='new' and last_message_text='newer inbound') then raise exception 'V3 newer state overwritten'; end if;
    if scenario='other-thread-deletion' then perform apply_message_deletion(w,c,'OTHER-MID'); end if;
    -- Even if a legacy writer reopens the clean thread, a different key cannot send twice.
    if scenario='clean' then
      update conversations set status='new' where id=v;
      select context_rev into rev from conversations where id=v;
      if exists(select 1 from claim_message_reply(w,c,v,m,cr,rev,'auto_reply','v3-second:'||v,'second reply',null)) then raise exception 'V3 duplicate automatic reply'; end if;
      if exists(select 1 from claim_message_reply(w,c,v,m,cr,rev,'owner_reply','v3-typed:'||v,'second reply',null)) then raise exception 'V3 duplicate typed reply'; end if;
      -- Scrub a related audit row without destroying assignment/attribution metadata.
      insert into action_log(brand_id,workspace_id,kind,ref_id,detail) values('synthetic',w,'assigned',v,'{"assignee":"synthetic","actor":"synthetic"}') returning id into assignment;
      insert into action_log(brand_id,workspace_id,kind,ref_id,detail) values('synthetic',w,'owner_reply',a,jsonb_build_object('text',marker,'actor','synthetic','attempt',1)) returning id into audit_id;
      perform register_message_deletion(w,c,'MID-'||scenario,'CONTACT-'||scenario,'in',now());
      perform apply_message_deletion(w,c,'MID-'||scenario);
      if (select detail from action_log where id=assignment) is distinct from '{"assignee":"synthetic","actor":"synthetic"}'::jsonb then raise exception 'V3 unrelated assignment audit redacted'; end if;
      if (select detail from action_log where id=audit_id) is distinct from '{"actor":"synthetic","attempt":1,"redacted":true}'::jsonb then raise exception 'V3 related audit not selectively redacted'; end if;
    end if;
  end loop;
end;
$$;
rollback;

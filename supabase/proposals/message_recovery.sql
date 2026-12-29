-- REVIEW ONLY: NOT a migration. Load after message_lifecycle.sql and message_lifecycle_work.sql.
-- Private messages that no webhook brought, read back from the platform (docs/MESSAGE_RECOVERY.md).
-- Nothing runs until MESSAGE_RECOVERY is set AND a page is switched on here with enable_message_recovery.
-- Nothing in this file starts an agent, a reply, a notification or a job.
begin;

-- Set by every scan that saw this message on the platform. It changes nothing about the message.
alter table public.messages add column if not exists seen_at timestamptz;

-- One row for each page that may be read. Three different things are kept apart on purpose:
--   observed_until   up to here a scan reached the visible end, and all it saw was stored or put on record as a gap.
--                    Reading twice with the same result proves nothing more than that.
--   verified_*       the stretch where messages that came another way (a webhook, a reply we sent) were all seen by
--                    the scan too, and no gap is open. Still no promise about what the platform doesn't show.
--   message_recovery_gaps   what is known to be missing. Progress never removes a gap.
create table if not exists public.message_recovery (
  channel_id uuid primary key,
  workspace_id uuid not null,
  enabled boolean not null default false,
  -- unproven: nothing shows yet that this connection can read, and that its ids are the webhook's. Nothing is stored.
  state text not null default 'unproven' check (state in ('unproven','working','blocked')),
  connection_rev bigint not null default 0,
  starts_at timestamptz not null default now(),
  observed_until timestamptz,
  verified_from timestamptz,
  verified_until timestamptz,
  next_run_at timestamptz not null default now(),
  failures integer not null default 0,
  last_run_at timestamptz,
  last_error text check (last_error is null or last_error ~ '^[a-z_]{1,40}$'),
  -- Counts only.
  last_result jsonb,
  -- The scan under way: whoever holds scan_id. progress: where to go on (store mode only, dropped when it ends).
  scan_id uuid,
  scan_mode text check (scan_mode in ('compare','store')),
  scan_since timestamptz,
  scan_until timestamptz,
  scan_started_at timestamptz,
  lease_until timestamptz,
  progress jsonb,
  foreign key (channel_id,workspace_id) references public.channels(id,workspace_id) on delete cascade
);
alter table public.message_recovery enable row level security;
revoke all on public.message_recovery from public, anon, authenticated, service_role;
grant select, insert, update on public.message_recovery to service_role;

-- No text and no names. subject: the person's id on the platform, 'thread:<id>' while the person is unknown, '' for the whole page.
create table if not exists public.message_recovery_gaps (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null,
  workspace_id uuid not null,
  subject text not null,
  conversation_id uuid references public.conversations(id) on delete cascade,
  reason text not null check (reason in ('hidden','unreadable','unusable','ids_differ','not_seen','too_old','unverified')),
  from_at timestamptz not null,
  to_at timestamptz not null,
  missing integer,
  tries integer not null default 1,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (channel_id,workspace_id) references public.channels(id,workspace_id) on delete cascade
);
create unique index if not exists message_recovery_gaps_open_idx on public.message_recovery_gaps (channel_id,subject,reason) where resolved_at is null;
create index if not exists message_recovery_gaps_conversation_idx on public.message_recovery_gaps (conversation_id) where resolved_at is null;
alter table public.message_recovery_gaps enable row level security;
revoke all on public.message_recovery_gaps from public, anon, authenticated, service_role;
-- Deleting is only for a person whose data must go.
grant select, insert, update, delete on public.message_recovery_gaps to service_role;

-- People whose data was deleted on request: never read back, for whichever workspace has the page, also after
-- it was disconnected or moved. A digest, so that the list says nothing by itself. It outlives page and workspace.
create table if not exists public.message_recovery_exclusions (
  subject text primary key check (subject ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.message_recovery_exclusions enable row level security;
revoke all on public.message_recovery_exclusions from public, anon, authenticated, service_role;
grant select, insert on public.message_recovery_exclusions to service_role;

create or replace function public.recovery_subject(p_platform text, p_account text, p_contact text) returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(p_platform||chr(31)||p_account||chr(31)||p_contact,'UTF8')),'hex')
$$;

create or replace function public.recovery_excluded(p_platform text, p_account text, p_contact text) returns boolean language sql stable set search_path = public as $$
  select exists(select 1 from public.message_recovery_exclusions where subject=public.recovery_subject(p_platform,p_account,p_contact))
$$;

-- Which of these people must not be read back.
create or replace function public.excluded_from_recovery(p_workspace uuid, p_channel uuid, p_contacts text[]) returns text[] language sql stable set search_path = public as $$
  select coalesce(array_agg(x),'{}') from public.channels c, unnest(p_contacts) x where c.id=p_channel and c.workspace_id=p_workspace and public.recovery_excluded(c.platform,c.external_id,x)
$$;

-- The FIRST step of a deletion request, before the person's rows are erased: from its commit on nothing brings them back.
create or replace function public.exclude_person_from_recovery(p_platform text, p_account text, p_contact text) returns void language plpgsql set search_path = public set lock_timeout = '5s' as $$
begin
  if p_platform not in ('facebook','instagram') or coalesce(p_account,'')='' or coalesce(p_contact,'')='' then raise exception 'invalid person' using errcode='22023'; end if;
  perform 1 from public.channels where platform=p_platform and external_id=p_account order by id for no key update;
  insert into public.message_recovery_exclusions(subject) values(public.recovery_subject(p_platform,p_account,p_contact)) on conflict do nothing;
  delete from public.message_recovery_gaps g using public.channels c where c.id=g.channel_id and c.platform=p_platform and c.external_id=p_account and g.subject=p_contact;
  -- A scan under way may hold their id: it starts again without them.
  update public.message_recovery r set progress=null,scan_id=null,lease_until=null from public.channels c where c.id=r.channel_id and c.platform=p_platform and c.external_id=p_account;
end;
$$;

-- Switches one page on or off. Off keeps progress and gaps. What came before starts_at is never read.
create or replace function public.enable_message_recovery(p_workspace uuid, p_channel uuid, p_enabled boolean, p_starts_at timestamptz default now()) returns void language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare rev bigint;
begin
  select connection_rev into rev from public.channels where id=p_channel and workspace_id=p_workspace and moved_at is null for no key update;
  if not found then raise exception 'invalid recovery channel' using errcode='SK004'; end if;
  if p_starts_at is null or p_starts_at>now() or p_starts_at<now()-interval '7 days' then raise exception 'invalid recovery start' using errcode='22023'; end if;
  insert into public.message_recovery(channel_id,workspace_id,enabled,connection_rev,starts_at) values(p_channel,p_workspace,p_enabled,rev,p_starts_at)
    on conflict (channel_id) do update set enabled=excluded.enabled,next_run_at=now(),failures=0,scan_id=null,lease_until=null,progress=null;
end;
$$;

-- For the functions below: the page and its scan, locked. SK004 when it is no longer this scan's to go on with.
create or replace function public.lock_recovery_scan(p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_mode text) returns public.message_recovery language plpgsql set search_path = public as $$
declare r message_recovery;
begin
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace and status='active' and moved_at is null and connection_rev=p_connection for no key update;
  if not found then raise exception 'the connection changed' using errcode='SK004'; end if;
  select * into r from public.message_recovery where channel_id=p_channel and workspace_id=p_workspace for update;
  if not found or not r.enabled or p_scan is null or r.scan_id is distinct from p_scan or r.scan_mode is distinct from p_mode or r.connection_rev<>p_connection or r.lease_until<now() then
    raise exception 'the scan is over' using errcode='SK004';
  end if;
  return r;
end;
$$;

create or replace function public.open_recovery_gap(p_channel uuid, p_workspace uuid, p_subject text, p_conversation uuid, p_reason text, p_from timestamptz, p_to timestamptz, p_missing integer default null) returns void language sql set search_path = public as $$
  insert into public.message_recovery_gaps(channel_id,workspace_id,subject,conversation_id,reason,from_at,to_at,missing) values(p_channel,p_workspace,p_subject,p_conversation,p_reason,p_from,p_to,p_missing)
    on conflict (channel_id,subject,reason) where resolved_at is null do update set from_at=least(message_recovery_gaps.from_at,excluded.from_at),to_at=greatest(message_recovery_gaps.to_at,excluded.to_at),
      missing=excluded.missing,conversation_id=coalesce(excluded.conversation_id,message_recovery_gaps.conversation_id),tries=message_recovery_gaps.tries+1,last_seen_at=now()
$$;

-- Takes the scan of this page, or says why not. p_mode is what the app is set to; a page that hasn't proven itself is only compared.
create or replace function public.begin_recovery_scan(p_workspace uuid, p_channel uuid, p_connection bigint, p_mode text, p_delay_seconds integer, p_lease_seconds integer) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare r message_recovery; mode text; since timestamptz; until timestamptz; resumes boolean; horizon timestamptz := now()-interval '7 days';
begin
  if p_mode is null or p_mode not in ('compare','store') or p_delay_seconds not between 60 and 86400 or p_lease_seconds not between 30 and 900 then raise exception 'invalid recovery scan' using errcode='22023'; end if;
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace and status='active' and moved_at is null and connection_rev=p_connection for no key update;
  if not found then return '{"why":"connection"}'::jsonb; end if;
  select * into r from public.message_recovery where channel_id=p_channel and workspace_id=p_workspace for update;
  if not found or not r.enabled then return '{"why":"off"}'::jsonb; end if;
  if r.connection_rev<>p_connection then
    -- Connected again: what the old connection could read proves nothing about this one.
    update public.message_recovery set connection_rev=p_connection,state='unproven',scan_id=null,lease_until=null,progress=null,failures=0,last_error=null,next_run_at=now() where channel_id=p_channel returning * into r;
  end if;
  if r.scan_id is not null and r.lease_until>now() then return '{"why":"busy"}'::jsonb; end if;
  if r.next_run_at>now() then return '{"why":"not_due"}'::jsonb; end if;
  mode := case when p_mode='store' and r.state='working' then 'store' else 'compare' end;
  resumes := mode='store' and r.scan_mode='store' and r.progress is not null and r.scan_started_at>now()-interval '6 hours';
  until := case when resumes then r.scan_until else now()-make_interval(secs => p_delay_seconds) end;
  -- From the last stretch that was verified, not from where it was last read: what is not verified is read again. And a
  -- day before that once more: the platform may show a message later than it was written.
  since := case when resumes then r.scan_since when mode='compare' then horizon else greatest(horizon,r.starts_at,least(coalesce(r.verified_until,r.starts_at),coalesce(r.observed_until,r.starts_at))-interval '1 day') end;
  if since>=until then return '{"why":"not_due"}'::jsonb; end if;
  update public.message_recovery set scan_id=gen_random_uuid(),scan_mode=mode,scan_since=since,scan_until=until,scan_started_at=case when resumes then r.scan_started_at else now() end,
    lease_until=now()+make_interval(secs => p_lease_seconds),progress=case when resumes then progress end,last_run_at=now() where channel_id=p_channel returning * into r;
  return jsonb_build_object('scan',r.scan_id,'mode',mode,'since',since,'until',until,'progress',r.progress,
    'gaps',case when mode='store' then (select coalesce(jsonb_object_agg(subject,f),'{}') from (select subject,greatest(min(from_at),horizon) f from public.message_recovery_gaps
      where channel_id=p_channel and resolved_at is null and subject<>'' and subject not like 'thread:%' group by subject) g) else '{}'::jsonb end);
end;
$$;

-- p_messages: [{"id","direction","text","at"}], all of one person and within the window. p_hidden: ids the platform lists without showing them.
create or replace function public.recovery_ids(p_messages jsonb, p_hidden text[]) returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct x),'{}') from (select e->>'id' x from jsonb_array_elements(p_messages) e union all select unnest(p_hidden)) i
$$;

-- Something other than recovery vouches for this message and its id: a webhook brought it, or we sent it.
create or replace function public.recovery_witness(p_channel uuid, p_message uuid) returns boolean language sql stable set search_path = public as $$
  select exists(select 1 from public.messages m where m.id=p_message and m.deleted_at is null and m.external_id is not null and m.external_id not like 'manual:%' and (
    exists(select 1 from public.inbound_events e where e.channel_id=p_channel and e.type='message' and e.external_id=m.external_id and e.source='webhook' and e.status<>'rejected')
    or exists(select 1 from public.outbound_actions a where a.channel_id=p_channel and a.external_id=m.external_id and a.status='sent')))
$$;

-- Compare mode: how one chat on the platform fits what is stored. Only reads, and answers with counts. Nothing it was given is kept.
create or replace function public.compare_recovery_thread(p_workspace uuid, p_channel uuid, p_contact text, p_messages jsonb, p_hidden text[] default '{}') returns jsonb language sql stable set search_path = public as $$
  with c as (select * from public.channels where id=p_channel and workspace_id=p_workspace),
  given as (select x.id,x.direction from jsonb_to_recordset(p_messages) as x(id text,direction text) union all select h,null from unnest(p_hidden) h),
  found as (select g.id,g.direction,m.id mid,m.direction dir,m.recovered_at,v.thread_key from given g
    left join lateral (select m.* from public.messages m join public.conversations v on v.id=m.conversation_id where m.external_id=g.id and v.channel_id=p_channel and v.kind='message' limit 1) m on true
    left join public.conversations v on v.id=m.conversation_id)
  select jsonb_build_object(
    'excluded',(select count(*) from c where public.recovery_excluded(c.platform,c.external_id,p_contact)),
    'known',count(*) filter (where mid is not null),
    'missing_here',count(*) filter (where mid is null and not exists(select 1 from public.message_tombstones t where t.channel_id=p_channel and t.external_id=found.id)),
    'conflicts',count(*) filter (where mid is not null and (thread_key<>p_contact or (direction is not null and direction<>dir))),
    'witnesses',count(*) filter (where mid is not null and thread_key=p_contact and public.recovery_witness(p_channel,mid))) from found
$$;

create or replace function public.recovery_witnesses(p_workspace uuid, p_channel uuid, p_from timestamptz, p_to timestamptz) returns table(message_id uuid, seen_at timestamptz) language sql stable set search_path = public as $$
  select m.id,m.seen_at from public.channels c join public.conversations v on v.channel_id=c.id and v.kind='message' join public.messages m on m.conversation_id=v.id
    where c.id=p_channel and c.workspace_id=p_workspace and m.created_at>p_from and m.created_at<=p_to and public.recovery_witness(p_channel,m.id) and not public.recovery_excluded(c.platform,c.external_id,v.thread_key)
$$;

-- Stores what one person and the page wrote, all or nothing. Never starts work: a chat that needs an answer goes to the owner.
-- p_from: from when on this chat was read (earlier than the scan's own start while a gap is open). p_visible_from: the oldest message
-- the platform showed, if it may have more since p_from; null when it gave the ids of all. p_newer: it also shows messages after the window, or some that can't be used, so nothing is decided about who has the last word.
-- p_gap: 'hidden' | 'unusable' as the reader saw it, or null for a complete look at this chat since p_from.
create or replace function public.store_recovered_thread(
  p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_contact text, p_name text, p_messages jsonb, p_hidden text[], p_from timestamptz, p_visible_from timestamptz, p_newer boolean, p_gap text, p_thread text
) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare r message_recovery; c channels; v conversations; ids text[]; latest timestamptz; top timestamptz; dir text; gap text := p_gap; missing integer; isnew boolean := false; added integer := 0; live integer; matched integer; waits boolean;
begin
  r := public.lock_recovery_scan(p_workspace,p_channel,p_connection,p_scan,'store');
  if r.state<>'working' then raise exception 'recovery is not proven' using errcode='SK004'; end if;
  if p_contact is null or length(p_contact) not between 1 and 1000 or p_contact<>btrim(p_contact) or p_contact~'[[:cntrl:]]' or jsonb_typeof(p_messages)<>'array' or jsonb_array_length(p_messages)>50
    or cardinality(p_hidden)>2000 or p_from is null or p_from<now()-interval '8 days' or (p_gap is not null and p_gap not in ('hidden','unusable'))
    or exists(select 1 from jsonb_to_recordset(p_messages) as x(id text,direction text,text text,at timestamptz) where x.id is null or length(x.id) not between 1 and 1000 or x.id like 'manual:%'
      or x.direction is null or x.direction not in ('in','out') or coalesce(btrim(x.text),'')='' or length(x.text)>20000 or x.at is null or x.at<p_from or x.at>r.scan_until)
    or (select count(distinct x->>'id') from jsonb_array_elements(p_messages) x)<>jsonb_array_length(p_messages) then raise exception 'invalid recovered messages' using errcode='22023'; end if;
  select * into c from public.channels where id=p_channel;
  update public.message_recovery set lease_until=greatest(lease_until,now()+interval '2 minutes') where channel_id=p_channel;
  if public.recovery_excluded(c.platform,c.external_id,p_contact) then
    delete from public.message_recovery_gaps where channel_id=p_channel and subject='thread:'||p_thread;
    return '{"excluded":1}'::jsonb;
  end if;
  -- It could be read after all, and now we know whose it is.
  update public.message_recovery_gaps set resolved_at=now() where channel_id=p_channel and subject='thread:'||p_thread and resolved_at is null and from_at>=p_from;
  ids := public.recovery_ids(p_messages,p_hidden);
  if cardinality(ids)=0 and p_gap is null then
    update public.message_recovery_gaps set resolved_at=now() where channel_id=p_channel and subject=p_contact and resolved_at is null and from_at>=p_from;
    return '{"added":0}'::jsonb;
  end if;
  select * into v from public.conversations where channel_id=p_channel and kind='message' and thread_key=p_contact for no key update;
  if found and v.workspace_id<>p_workspace then raise exception 'invalid message ownership' using errcode='SK004'; end if;

  -- One id is one message: elsewhere, the other way round, or at another time it is not the same one.
  if exists(select 1 from public.messages m join public.conversations x on x.id=m.conversation_id where x.channel_id=p_channel and x.kind='message' and m.external_id=any(ids) and x.id is distinct from v.id)
    or exists(select 1 from jsonb_to_recordset(p_messages) as g(id text,direction text,at timestamptz) join public.messages m on m.conversation_id=v.id and m.external_id=g.id
      where m.direction<>g.direction or abs(extract(epoch from m.created_at-g.at))>=2) then gap := 'ids_differ'; end if;
  -- Live messages in the part we can see, and not one of them under the id we know: the ids are not the webhook's, and all would be stored twice.
  if v.id is not null and gap is distinct from 'ids_differ' then
    select count(*),count(*) filter (where external_id=any(ids)) into live,matched from public.messages where conversation_id=v.id and deleted_at is null and recovered_at is null
      and external_id is not null and external_id not like 'manual:%' and created_at>=coalesce(p_visible_from,p_from)+interval '1 second' and created_at<=r.scan_until;
    if live>0 and matched=0 then gap := 'ids_differ'; end if;
  end if;
  if gap='ids_differ' then
    perform public.open_recovery_gap(p_channel,p_workspace,p_contact,v.id,gap,p_from,r.scan_until,cardinality(ids));
    return '{"added":0,"gaps":1}'::jsonb;
  end if;

  if v.id is null and exists(select 1 from jsonb_array_elements(p_messages) g where not exists(select 1 from public.message_tombstones t where t.channel_id=p_channel and t.external_id=g->>'id')) then
    insert into public.conversations(workspace_id,channel_id,platform,kind,thread_key,contact_id,contact_name,status,decision_reason,last_message_at)
      values(p_workspace,p_channel,c.platform,'message',p_contact,p_contact,nullif(left(btrim(coalesce(p_name,'')),200),''),'needs_owner','message recovered; review conversation','-infinity')
      on conflict (channel_id,kind,thread_key) do nothing returning * into v;
    if v.id is null then raise exception 'the conversation was just created' using errcode='40001'; end if;
    isnew := true;
  end if;
  if v.id is not null then -- otherwise all of it was deleted, or none of it can be used
  select max(created_at) into latest from public.messages where conversation_id=v.id and deleted_at is null;
  insert into public.messages(conversation_id,workspace_id,direction,sent_by,external_id,text,created_at,recovered_at,seen_at)
    select v.id,p_workspace,g.direction,case g.direction when 'in' then 'contact' else 'owner' end,g.id,g.text,g.at,now(),now()
    from jsonb_to_recordset(p_messages) as g(id text,direction text,text text,at timestamptz)
    where not exists(select 1 from public.message_tombstones t where t.channel_id=p_channel and t.external_id=g.id) order by g.at,g.id
    on conflict (conversation_id,external_id) where external_id is not null do nothing;
  get diagnostics added = row_count;
  update public.messages set seen_at=now() where conversation_id=v.id and external_id=any(ids) and seen_at is distinct from now();

  if added>0 then
    select g.at,min(g.direction) into top,dir from (select at,direction,max(at) over () m from jsonb_to_recordset(p_messages) as g(id text,direction text,at timestamptz)
      where exists(select 1 from public.messages m where m.conversation_id=v.id and m.external_id=g.id and m.recovered_at=now())) g where g.at=g.m group by g.at having count(distinct g.direction)=1;
    waits := exists(select 1 from public.outbound_actions where conversation_id=v.id and status in ('sending','unknown'));
    if not isnew then perform public.set_aside_message_drafts(v.id,'the conversation changed'); end if;
    -- The platform's list has whole seconds. `top` null: two at the same second, both ways.
    if top is not null and (latest is null or top>latest) then
      update public.conversations set last_message_at=greatest(last_message_at,top),
        last_message_text=(select text from public.messages where conversation_id=v.id and created_at=top and direction=dir and deleted_at is null order by id desc limit 1),
        status=case when isnew then case when dir='out' and not coalesce(p_newer,false) then 'replied' else 'needs_owner' end when coalesce(p_newer,false) or waits then case when status='pending_approval' then 'needs_owner' else status end
          when dir='in' and status<>'ignored' then 'needs_owner' when dir='out' and status not in ('done','ignored') then 'replied' else status end,
        decision_reason=case when isnew and dir='out' and not coalesce(p_newer,false) then 'answered on the platform' when isnew then decision_reason when waits then decision_reason
          when coalesce(p_newer,false) then case when status='pending_approval' then 'message recovered; review conversation' else decision_reason end
          when dir='in' and status<>'ignored' then 'message recovered; review conversation' when dir='out' and status not in ('done','ignored') then 'answered on the platform' else decision_reason end,
        error=case when waits or coalesce(p_newer,false) then error else null end where id=v.id;
    elsif not isnew then
      update public.conversations set status='needs_owner',decision_reason='an older message arrived; review conversation' where id=v.id and status='pending_approval';
    end if;
    -- The last thing the customer said is one that recovery brought. What waits for the agent here would pick up that one.
    if (select recovered_at from public.messages where conversation_id=v.id and direction='in' and deleted_at is null order by created_at desc,id desc limit 1)=now() then
      update public.conversations set status='needs_owner',decision_reason='message recovered; review conversation',error=null where id=v.id and status in ('new','error');
    end if;
    update public.conversations set last_inbound_at=(select max(created_at) from public.messages where conversation_id=v.id and direction='in' and deleted_at is null),
      last_message_at=case when last_message_at='-infinity' then (select max(created_at) from public.messages where conversation_id=v.id and deleted_at is null) else last_message_at end where id=v.id;
  end if;

  end if;

  -- What the platform lists but doesn't show is only missing if we don't have it.
  if gap='hidden' and cardinality(p_hidden)>0 then
    select count(*) into missing from unnest(p_hidden) h where not exists(select 1 from public.messages m where m.conversation_id=v.id and m.external_id=h)
      and not exists(select 1 from public.message_tombstones t where t.channel_id=p_channel and t.external_id=h);
    if missing=0 then gap := null; end if;
  end if;
  if gap is null then
    update public.message_recovery_gaps set resolved_at=now() where channel_id=p_channel and subject=p_contact and resolved_at is null and from_at>=p_from;
    get diagnostics missing = row_count;
    return jsonb_build_object('added',added,'gaps_closed',missing);
  end if;
  perform public.open_recovery_gap(p_channel,p_workspace,p_contact,v.id,gap,p_from,r.scan_until,missing);
  return jsonb_build_object('added',added,'gaps',1);
end;
$$;

-- A chat that could not be read at all, after it was tried again.
create or replace function public.mark_recovery_thread_unreadable(p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_subject text) returns void language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare r message_recovery; c channels;
begin
  r := public.lock_recovery_scan(p_workspace,p_channel,p_connection,p_scan,'store');
  if p_subject is null or length(p_subject) not between 1 and 1100 then raise exception 'invalid gap' using errcode='22023'; end if;
  select * into c from public.channels where id=p_channel;
  if public.recovery_excluded(c.platform,c.external_id,p_subject) then return; end if;
  perform public.open_recovery_gap(p_channel,p_workspace,p_subject,(select id from public.conversations where channel_id=p_channel and kind='message' and thread_key=p_subject),'unreadable',r.scan_since,r.scan_until);
end;
$$;

-- Out of time in the middle of a scan: the next run goes on from here.
create or replace function public.pause_recovery_scan(p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_progress jsonb) returns void language plpgsql set search_path = public set lock_timeout = '5s' as $$
begin
  perform public.lock_recovery_scan(p_workspace,p_channel,p_connection,p_scan,'store');
  if p_progress is null or jsonb_typeof(p_progress)<>'object' or length(p_progress::text)>2000000 then raise exception 'invalid progress' using errcode='22023'; end if;
  update public.message_recovery set progress=p_progress,scan_id=null,lease_until=null,next_run_at=now() where channel_id=p_channel;
end;
$$;

create or replace function public.recovery_counts_only(p_counts jsonb) returns boolean language sql immutable set search_path = public as $$
  select jsonb_typeof(p_counts)='object' and not exists(select 1 from jsonb_each(case when jsonb_typeof(p_counts)='object' then p_counts else '{}' end) where key !~ '^[a-z_]{1,40}$' or jsonb_typeof(value)<>'number')
$$;

-- It could not go on. Progress, gaps and what is stored stay as they are.
create or replace function public.fail_recovery_scan(p_workspace uuid, p_channel uuid, p_scan uuid, p_error text, p_wait_seconds integer) returns void language plpgsql set search_path = public set lock_timeout = '5s' as $$
begin
  if p_error is null or p_error !~ '^[a-z_]{1,40}$' or p_wait_seconds not between 0 and 604800 then raise exception 'invalid failure' using errcode='22023'; end if;
  perform 1 from public.channels where id=p_channel and workspace_id=p_workspace for no key update;
  update public.message_recovery set failures=failures+1,last_error=p_error,scan_id=null,lease_until=null,
    state=case when p_error='permission' then 'blocked' else state end,
    -- A page marker the platform no longer takes: from the start next time.
    progress=case when p_error in ('refused','changed','too_large','unstable') then null else progress end,
    next_run_at=now()+least(make_interval(secs => p_wait_seconds)*power(2,least(failures,5)),interval '1 day')
    where channel_id=p_channel and workspace_id=p_workspace and scan_id=p_scan;
end;
$$;

-- Ends a comparison. Progress and gaps are not touched. It can prove the connection, and it can show that it doesn't work.
create or replace function public.finish_recovery_comparison(p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_counts jsonb, p_wait_seconds integer) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare r message_recovery; expected integer; seen integer; answer jsonb;
begin
  r := public.lock_recovery_scan(p_workspace,p_channel,p_connection,p_scan,'compare');
  if public.recovery_counts_only(p_counts) is not true then raise exception 'counts only' using errcode='22023'; end if;
  select count(*) into expected from public.recovery_witnesses(p_workspace,p_channel,r.scan_since,r.scan_until);
  seen := coalesce((p_counts->>'witnesses')::numeric,0);
  answer := p_counts || jsonb_build_object('witnesses_expected',expected);
  update public.message_recovery set last_result=answer,scan_id=null,lease_until=null,progress=null,failures=0,last_error=case when expected>0 and seen=0 then 'contradicted' when seen=0 then 'no_proof' end,
    state=case when seen>0 and coalesce((p_counts->>'conflicts')::numeric,0)=0 then 'working' when expected>0 and seen=0 then 'unproven' when state='blocked' then 'unproven' else state end,
    -- Proven just now: a store run may start with the next call.
    next_run_at=case when seen>0 and state<>'working' then now() else now()+make_interval(secs => p_wait_seconds) end where channel_id=p_channel;
  return answer;
end;
$$;

-- Ends a scan that reached the visible end and stayed calm. p_threads: chats it listed. Only here progress moves.
create or replace function public.close_recovery_scan(p_workspace uuid, p_channel uuid, p_connection bigint, p_scan uuid, p_threads integer, p_counts jsonb, p_wait_seconds integer) returns jsonb language plpgsql set search_path = public set lock_timeout = '5s' as $$
declare r message_recovery; reached timestamptz; base timestamptz; expected integer; seen integer; how text; ok boolean := false;
begin
  r := public.lock_recovery_scan(p_workspace,p_channel,p_connection,p_scan,'store');
  if public.recovery_counts_only(p_counts) is not true or p_threads is null or p_threads<0 then raise exception 'counts only' using errcode='22023'; end if;
  reached := coalesce(r.observed_until,r.starts_at);
  select count(*),count(*) filter (where w.seen_at>=r.scan_started_at) into expected,seen from public.recovery_witnesses(p_workspace,p_channel,r.scan_since,r.scan_until) w;
  if p_threads=0 or (expected>0 and seen=0) then
    -- It showed chats before, or we know of some: an answer without them is no answer.
    update public.message_recovery set state='unproven',last_error=case when p_threads=0 then 'empty' else 'contradicted' end,scan_id=null,lease_until=null,progress=null,next_run_at=now()+make_interval(secs => p_wait_seconds),failures=failures+1 where channel_id=p_channel;
    return jsonb_build_object('outcome','not_believed');
  end if;
  -- Longer ago than can be read back: what nobody looked at is on record before progress moves past it.
  if r.scan_since>reached then perform public.open_recovery_gap(p_channel,p_workspace,'',null,'too_old',reached,r.scan_since); end if;
  if seen=expected then update public.message_recovery_gaps set resolved_at=now() where channel_id=p_channel and subject='' and reason='not_seen' and resolved_at is null and from_at>=r.scan_since; end if;
  if seen<expected then perform public.open_recovery_gap(p_channel,p_workspace,'',null,'not_seen',r.scan_since,r.scan_until,expected-seen); end if;
  if expected>0 and seen=expected and not exists(select 1 from public.message_recovery_gaps where channel_id=p_channel and resolved_at is null and reason<>'unverified' and from_at<r.scan_until and to_at>r.scan_since) then
    ok := true;
    base := coalesce(r.verified_until,r.starts_at);
    -- A stretch in between that was never verified, and now is too old to be: said, not skipped.
    if r.scan_since>base then perform public.open_recovery_gap(p_channel,p_workspace,'',null,'unverified',base,r.scan_since); end if;
  end if;
  update public.message_recovery set observed_until=greatest(reached,r.scan_until),
    verified_from=case when not ok then verified_from when verified_until is null or r.scan_since>verified_until then r.scan_since else verified_from end,
    verified_until=case when ok then greatest(coalesce(verified_until,r.scan_until),r.scan_until) else verified_until end,
    last_result=p_counts||jsonb_build_object('witnesses',seen,'witnesses_expected',expected),last_error=null,failures=0,scan_id=null,lease_until=null,progress=null,next_run_at=now()+make_interval(secs => p_wait_seconds) where channel_id=p_channel;
  how := case when ok then 'verified' else 'observed' end;
  return jsonb_build_object('outcome',how,'witnesses',seen,'witnesses_expected',expected,'open_gaps',(select count(*) from public.message_recovery_gaps where channel_id=p_channel and resolved_at is null));
end;
$$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('recovery_subject','recovery_excluded','excluded_from_recovery','exclude_person_from_recovery','enable_message_recovery',
    'lock_recovery_scan','open_recovery_gap','begin_recovery_scan','recovery_ids','compare_recovery_thread','recovery_witness','recovery_witnesses','store_recovered_thread','mark_recovery_thread_unreadable',
    'pause_recovery_scan','recovery_counts_only','fail_recovery_scan','finish_recovery_comparison','close_recovery_scan') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
commit;
notify pgrst, 'reload schema';

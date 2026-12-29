-- REVIEW ONLY: NOT a migration. The last step of activation: run it once every running server has MESSAGE_LIFECYCLE=on.
-- From here on the database refuses a private message's draft, request or reply that did not come through the
-- functions of message_lifecycle_work.sql, whichever code asks for it (SK006). Comments are not touched.
-- They mark their transaction themselves (skedix.message_rpc); a caller through the API can't.
begin;

create or replace function public.is_private_chat(p_conversation uuid) returns boolean language sql stable set search_path = public as $$
  select exists(select 1 from public.conversations where id=p_conversation and kind='message')
$$;
create or replace function public.by_message_rpc() returns boolean language sql stable as $$ select coalesce(current_setting('skedix.message_rpc',true),'')='on' $$;

create or replace function public.guard_unversioned_send() returns trigger language plpgsql set search_path = public as $$
begin
  if public.by_message_rpc() or not public.is_private_chat(new.conversation_id) then return new; end if;
  if tg_op='INSERT' or (new.status='sending' and old.status<>'sending') then raise exception 'a private reply must be reserved' using errcode='SK006'; end if;
  -- A page that moves marks what is on its way as unknown. Nothing else may settle a versioned reply.
  if old.context_rev is not null and not (new.status='unknown' and old.status='sending' and new.text=old.text and new.external_id is not distinct from old.external_id and new.dispatch_started_at is not distinct from old.dispatch_started_at) then
    raise exception 'a versioned reply is settled by its own functions' using errcode='SK006';
  end if;
  return new;
end;
$$;
drop trigger if exists outbound_actions_versioned on public.outbound_actions;
create trigger outbound_actions_versioned before insert or update on public.outbound_actions for each row execute function public.guard_unversioned_send();

create or replace function public.guard_unversioned_draft() returns trigger language plpgsql set search_path = public as $$
begin
  if public.by_message_rpc() or not public.is_private_chat(new.conversation_id) then return new; end if;
  if tg_op='INSERT' then raise exception 'a private draft needs its context' using errcode='SK006'; end if;
  -- Ending a draft is always fine. New words, another context or "sent" are not. A draft from before this has no context: how its reply ended may still be written.
  if new.context_rev is distinct from old.context_rev or new.message_id is distinct from old.message_id
    or (old.context_rev is not null and (new.status not in (old.status,'rejected') or (new.text<>'' and new.text<>old.text) or (new.final_text is not null and new.final_text is distinct from old.final_text))) then
    raise exception 'a private draft is changed by its own functions' using errcode='SK006';
  end if;
  return new;
end;
$$;
drop trigger if exists drafts_versioned on public.drafts;
create trigger drafts_versioned before insert or update on public.drafts for each row execute function public.guard_unversioned_draft();

create or replace function public.guard_unversioned_approval() returns trigger language plpgsql set search_path = public as $$
begin
  if public.by_message_rpc() or not public.is_private_chat(new.conversation_id) then return new; end if;
  if tg_op='INSERT' then raise exception 'a private request needs its context' using errcode='SK006'; end if;
  if new.context_rev is distinct from old.context_rev or new.message_id is distinct from old.message_id or new.draft_id is distinct from old.draft_id
    or (new.input is distinct from old.input and new.input<>'{}'::jsonb) or (new.content is distinct from old.content and new.content is not null) then
    raise exception 'a private request keeps its words and context' using errcode='SK006';
  end if;
  return new;
end;
$$;
drop trigger if exists approval_requests_versioned on public.approval_requests;
create trigger approval_requests_versioned before insert or update on public.approval_requests for each row execute function public.guard_unversioned_approval();

revoke all on function public.is_private_chat(uuid) from public, anon, authenticated;
revoke all on function public.by_message_rpc() from public, anon, authenticated;
grant execute on function public.is_private_chat(uuid), public.by_message_rpc() to service_role;
revoke all on function public.guard_unversioned_send() from public, anon, authenticated;
revoke all on function public.guard_unversioned_draft() from public, anon, authenticated;
revoke all on function public.guard_unversioned_approval() from public, anon, authenticated;

-- What was drafted before has no context to check, so it can't be sent as it is: the chat waits for the owner, who can ask for a new draft.
with old as (
  update public.drafts d set status='rejected',decided_at=now() from public.conversations v
    where v.id=d.conversation_id and v.kind='message' and d.status='pending' and d.context_rev is null
      and not exists(select 1 from public.outbound_actions o where o.draft_id=d.id and o.status in ('sending','unknown'))
    returning d.id,d.conversation_id
), ended as (
  update public.approval_requests a set status='cancelled',note='drafted before message versions' from old
    where a.draft_id=old.id and a.status in ('pending','approved') and a.execution_started_at is null returning a.id
)
update public.conversations set status='needs_owner',decision_reason='drafted before message versions; ask for a new draft'
  where id in (select conversation_id from old) and status='pending_approval';
commit;
notify pgrst, 'reload schema';

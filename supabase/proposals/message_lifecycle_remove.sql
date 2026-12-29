-- REVIEW ONLY. Run message_recovery_remove.sql first, if message_recovery.sql was loaded.
-- Undoes message_lifecycle_enforce.sql, _work.sql and message_lifecycle.sql, in that order. Set MESSAGE_LIFECYCLE=off first.
-- Kept on purpose: the added columns, and the tombstones and pending notices. Without them nobody would know what was erased,
-- and what still has to be. Once this has run, a message that is delivered again would be stored again.
begin;
drop trigger if exists outbound_actions_versioned on public.outbound_actions;
drop trigger if exists drafts_versioned on public.drafts;
drop trigger if exists approval_requests_versioned on public.approval_requests;
drop trigger if exists channels_message_connection_rev on public.channels;
drop trigger if exists messages_tombstone_guard on public.messages;
drop trigger if exists messages_context_rev on public.messages;
drop trigger if exists inbound_message_tombstone_guard on public.inbound_events;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (
    'guard_unversioned_send','guard_unversioned_draft','guard_unversioned_approval','is_private_chat','by_message_rpc',
    'set_aside_message_drafts','record_versioned_inbound_message','message_work_state','message_context_current','read_message_work_context','patch_versioned_message_conversation','save_versioned_message_draft','save_versioned_message_approval','message_approval_covers',
    'claim_message_reply','drop_stale_reservation','permit_message_reply','abandon_message_reply','finish_message_reply','record_versioned_message_outcome','resolve_message_reply','settle_message_echo',
    'bump_message_connection_rev','guard_message_tombstone','guard_message_event_tombstone','bump_message_context_rev',
    'register_message_deletion','apply_message_deletion','register_page_message_deletion','defer_message_deletion') loop
    execute 'drop function '||f||' cascade';
  end loop;
end;
$$;
commit;
notify pgrst, 'reload schema';

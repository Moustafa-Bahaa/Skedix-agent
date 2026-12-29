-- REVIEW ONLY. Undoes message_recovery.sql. Set MESSAGE_RECOVERY=off first.
-- Kept on purpose: the messages that were recovered (they are ordinary messages of the chat), the gaps, and the people who must not
-- be read back. Loading message_recovery.sql again goes on with them.
begin;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (
    'recovery_subject','recovery_excluded','excluded_from_recovery','exclude_person_from_recovery','enable_message_recovery','lock_recovery_scan','open_recovery_gap','begin_recovery_scan','recovery_ids',
    'compare_recovery_thread','recovery_witness','recovery_witnesses','store_recovered_thread','mark_recovery_thread_unreadable','pause_recovery_scan','recovery_counts_only','fail_recovery_scan',
    'finish_recovery_comparison','close_recovery_scan') loop
    execute 'drop function '||f||' cascade';
  end loop;
end;
$$;
update public.message_recovery set enabled=false,scan_id=null,lease_until=null,progress=null;
commit;
notify pgrst, 'reload schema';

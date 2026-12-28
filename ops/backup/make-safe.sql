-- For a RESTORED COPY only, through ops/backup/make-safe.sh: takes out what could reach real people.
-- No page token, no Telegram chat, nothing waiting to run. The copy can then be opened with the app.
--
-- Which database this is, is asked of the database itself: every Postgres cluster has a number of its
-- own (pg_control_system), which no setting, dump or restore can change or carry along. It has to be
--   1. the number make-safe.sh found in the list of copies on this computer (copy_id), and
--   2. the number restore.sh wrote into this very database when it filled it, empty, as a copy, and
--   3. not the number of the database the backup came from.
-- The checks and the changes are one statement: no part of it can run without the checks.
\set ON_ERROR_STOP 1
\if :{?copy_id}
\else
  \set copy_id ''
\endif
begin;
select set_config('skedix.copy_id', :'copy_id', true) \g /dev/null
do $$
declare
  here   text := (select system_identifier::text from pg_control_system());
  listed text := nullif(current_setting('skedix.copy_id', true), '');
  mark   record;
begin
  if listed is null then raise exception 'use ops/backup/make-safe.sh: it knows which databases are copies'; end if;
  if listed <> here then raise exception 'this is not the copy that is on the list'; end if;
  if to_regclass('skedix_copy.identity') is null then raise exception 'restore.sh did not make this database: it is not a copy'; end if;
  execute 'select count(*) as n, min(copy_id) as copy_id, min(source_id) as source_id, min(restored_at) as at from skedix_copy.identity' into mark;
  if mark.n <> 1 or mark.copy_id <> here then raise exception 'the mark of a copy in here belongs to another database'; end if;
  if mark.source_id = here then raise exception 'this is the database the backup came from'; end if;
  -- And what only a database in use has. Schedules are not restored, so a paused one counts too.
  if to_regclass('cron.job') is not null then
    execute 'select count(*) as n from cron.job' into mark;
    if mark.n > 0 then raise exception 'this database has a schedule, running or paused: it is in use'; end if;
  end if;
  if exists (select 1 from public.channels where access_token is not null)
     and exists (select 1 from public.jobs where created_at > (select restored_at from skedix_copy.identity)) then
    raise exception 'an app has been working on this database since it was restored';
  end if;

  update public.channels set access_token = null, status = 'disconnected';
  update public.workspaces set auto_reply_enabled = false, telegram_chat_id = null, telegram_link_code = null;
  update public.jobs set status = 'cancelled', cancel_requested = true, finished_at = now() where status = 'queued';
end $$;
commit;
select 'tokens left: ' || count(*) from public.channels where access_token is not null;

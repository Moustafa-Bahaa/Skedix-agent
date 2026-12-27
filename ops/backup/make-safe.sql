-- For the RESTORED COPY only, after it was compared: takes out what could reach real people.
-- No page token, no Telegram chat, nothing waiting to run. The copy can then be opened with the app.
-- Refuses unless it is told, on purpose:  psql -v copy=yes -f ops/backup/make-safe.sql
\set ON_ERROR_STOP 1
\if :{?copy}
\else
  \echo 'This empties tokens. Run it on the restored copy only, with -v copy=yes'
  \quit
\endif
begin;
do $$ begin
  if to_regclass('cron.job') is not null then
    if (select count(*) from cron.job where active) > 0 then raise exception 'this database has a running schedule: it looks like the real one'; end if;
  end if;
end $$;
update channels set access_token = null, status = 'disconnected';
update workspaces set auto_reply_enabled = false, telegram_chat_id = null, telegram_link_code = null;
update jobs set status = 'cancelled', cancel_requested = true, finished_at = now() where status = 'queued';
commit;
select 'tokens left: ' || count(*) from channels where access_token is not null;

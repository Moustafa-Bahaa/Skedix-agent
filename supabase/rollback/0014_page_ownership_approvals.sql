-- Undoes supabase/migrations/0014_page_ownership_approvals.sql. Deploy the older code first.
--
-- It stops, and changes nothing, once a page has rows in two workspaces: the older code can hold
-- a page once only, and merging them would mix two customers' conversations again. In that case
-- keep the database as it is: the older code works on it, except for taking over a page.
-- Lost with it: the record of moves, the record of hidden comments (action_log keeps a line for each one that succeeded), and who wrote and approved each reply since.

begin;

do $$ begin
  if exists (select 1 from channels group by platform, external_id having count(*) > 1) then
    raise exception 'a page has moved between workspaces since 0014: leave the database as it is and go back with the code only';
  end if;
end $$;

drop trigger if exists outbound_actions_guard on outbound_actions;
drop trigger if exists conversations_moved_guard on conversations;
drop function if exists guard_outbound_action();
drop table if exists comment_actions;
drop function if exists guard_comment_action();
drop function if exists guard_moved_conversation();
drop function if exists connect_channel(uuid, text, text, text, text, text, text, uuid);

alter table conversations drop constraint if exists conversations_channel_workspace_fkey;
drop index if exists channels_id_workspace_idx;
drop index if exists channels_live_page_idx;
drop index if exists channels_workspace_page_idx;
alter table channels add constraint channels_platform_external_id_key unique (platform, external_id);

alter table approval_requests drop column if exists created_by, drop column if exists executed_by;
alter table outbound_actions drop column if exists created_by, drop column if exists approved_by;
alter table channels drop column if exists released_at, drop column if exists moved_at, drop column if exists messages_from;
drop table if exists channel_transfers;

commit;

notify pgrst, 'reload schema';

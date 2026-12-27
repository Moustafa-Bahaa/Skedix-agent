-- What a database holds, one "name|value" line for each thing, to compare a copy with its source.
-- Only reads. Shows counts and hashes, never the content. Lines that begin with "info." may differ.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\pset fieldsep '|'
begin transaction isolation level repeatable read read only;
set local timezone = 'UTC'; set local datestyle = 'ISO'; set local extra_float_digits = 1; set local bytea_output = 'hex'; set local search_path = '';

select 'info.server', current_setting('server_version');
select 'tables', count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p');
select 'columns', count(*), md5(string_agg(concat_ws(':', table_name, column_name, data_type, is_nullable, column_default, generation_expression), ',' order by table_name collate "C", column_name collate "C")) from information_schema.columns where table_schema = 'public';
select 'indexes', count(*), md5(string_agg(indexdef, ',' order by indexdef collate "C")) from pg_indexes where schemaname = 'public';
select 'constraints.' || contype::text, count(*), md5(string_agg(d, ',' order by d collate "C")) from (select contype, conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) || ' ' || convalidated as d from pg_constraint where connamespace = 'public'::regnamespace and contype in ('p','u','f','c')) x group by contype order by 1;
select 'functions', count(*), md5(string_agg(d, ',' order by d collate "C")) from (select p.oid::regprocedure::text || md5(prosrc) || prosecdef || coalesce(proconfig::text, '') as d from pg_proc p where pronamespace = 'public'::regnamespace) x;
select 'triggers', count(*), md5(coalesce(string_agg(pg_get_triggerdef(t.oid), ',' order by pg_get_triggerdef(t.oid) collate "C"), '')) from pg_trigger t join pg_class c on c.oid = t.tgrelid where not tgisinternal and c.relnamespace = 'public'::regnamespace;
select 'rls.tables', count(*) from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity;
select 'rls.policies', count(*), md5(coalesce(string_agg(concat_ws(':', tablename, policyname, roles::text, cmd, qual, with_check), ',' order by tablename, policyname), '')) from pg_policies where schemaname = 'public';
select 'grants.tables', count(*), md5(string_agg(d, ',' order by d collate "C")) from (select c.relname || ':' || r || ':' || p as d from pg_class c, unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege(r, c.oid, p)) x;
select 'grants.functions', count(*), md5(string_agg(d, ',' order by d collate "C")) from (select p.oid::regprocedure::text || ':' || r as d from pg_proc p, unnest(array['anon','authenticated','service_role']) r where pronamespace = 'public'::regnamespace and has_function_privilege(r, p.oid, 'EXECUTE')) x;

-- Every row of every table of ours.
select format('select %L, count(*), md5(coalesce(string_agg(md5(t::text), '''' order by md5(t::text) collate "C"), '''')) from public.%I t', 'rows.' || relname, relname) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname collate "C" \gexec
select 'conversations.lost', count(*) from public.conversations v left join public.channels c on c.id = v.channel_id where c.id is null or c.workspace_id <> v.workspace_id;
select 'members.without.user', count(*) from public.workspace_members m left join auth.users u on u.id = m.user_id where u.id is null;

-- Who can sign in. The password hash goes into the hash, never out.
select 'auth.users', count(*), md5(coalesce(string_agg(concat_ws(':', id, email, encrypted_password, email_confirmed_at), ',' order by id), '')) from auth.users;
select 'auth.identities', count(*), md5(coalesce(string_agg(concat_ws(':', id, user_id, provider, provider_id), ',' order by id), '')) from auth.identities;

-- What the backup doesn't carry: to be set up by hand, or copied another way.
select 'info.extensions', string_agg(extname || ' in ' || nspname, ', ' order by extname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace;
select 'info.other.schemas', coalesce(string_agg(nspname, ', ' order by nspname), 'none') from pg_namespace where nspname !~ '^pg_' and nspname not in ('public','auth','storage','extensions','graphql','graphql_public','realtime','vault','information_schema','supabase_migrations','cron','net','pgbouncer','pgsodium','pgsodium_masks','supabase_functions');
select 'info.own.roles', coalesce(string_agg(rolname, ', ' order by rolname), 'none') from pg_roles where rolname !~ '^(pg_|supabase|postgres$|anon$|authenticated$|authenticator$|service_role$|dashboard_user$|pgbouncer$|pgsodium|cli_login)';
select to_regclass('storage.objects') is not null as has_storage, to_regclass('cron.job') is not null as has_cron, to_regclass('vault.secrets') is not null as has_vault \gset
\if :has_storage
  select 'info.storage.buckets', count(*) from storage.buckets;
  select 'info.storage.files', count(*) from storage.objects;
\endif
\if :has_cron
  -- Not the command: it carries CRON_SECRET.
  select 'info.cron', coalesce(string_agg(jobname || ' [' || schedule || '] ' || case when active then 'on' else 'off' end, ', ' order by jobname), 'none') from cron.job;
\endif
\if :has_vault
  select 'info.vault.secrets', count(*) from vault.secrets;
\endif
rollback;

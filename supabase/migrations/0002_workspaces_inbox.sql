-- Skedix agent, phase 2: many clients (workspaces), real logins, and one inbox
-- for comments and private messages on every connected channel.
--
-- Additive only: the phase 1 tables (comments, reply_drafts, ...) stay as they are,
-- so the running version keeps working until the new one is deployed.
-- Run once in the Supabase SQL editor, after 0001_init.sql.
-- Row Level Security is ON with no policies: only the server (service role key)
-- reads and writes. The server checks workspace membership on every request.

create extension if not exists "pgcrypto";

-- One workspace = one client (a brand with its pages and accounts).
create table if not exists workspaces (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name               text not null,
  brand              jsonb not null default '{}'::jsonb,
  auto_reply_enabled boolean not null default false,
  telegram_chat_id   text,
  telegram_link_code text unique,
  created_at         timestamptz not null default now()
);

create table if not exists workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null default 'owner' check (role in ('owner','admin','member')),
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists workspace_members_user_idx on workspace_members (user_id);

-- A connected Facebook Page or Instagram professional account.
-- access_token is encrypted by the server (AES-256-GCM, TOKEN_ENCRYPTION_KEY).
create table if not exists channels (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces(id) on delete cascade,
  platform      text not null check (platform in ('facebook','instagram')),
  external_id   text not null,          -- Page id, or Instagram user id
  page_id       text not null,          -- the Facebook Page that sends for it (same as external_id for facebook)
  name          text not null,
  username      text,
  access_token  text,
  status        text not null default 'active' check (status in ('active','disconnected','error')),
  error         text,
  created_at    timestamptz not null default now(),
  unique (platform, external_id)
);
create index if not exists channels_workspace_idx on channels (workspace_id);

-- One conversation = a private chat with one person, or one public comment thread.
create table if not exists conversations (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  channel_id          uuid not null references channels(id) on delete cascade,
  platform            text not null check (platform in ('facebook','instagram')),
  kind                text not null check (kind in ('comment','message')),
  thread_key          text not null,    -- comment: the top comment id; message: the person's id
  contact_id          text,
  contact_name        text,
  post_id             text,
  post_text           text,
  status              text not null default 'new'
                      check (status in ('new','pending_approval','needs_owner','replied','auto_replied','done','ignored','error')),
  category            text,
  classification      jsonb,
  decision_reason     text,
  error               text,
  last_message_at     timestamptz not null default now(),
  last_inbound_at     timestamptz,
  last_message_text   text,
  created_at          timestamptz not null default now(),
  unique (channel_id, kind, thread_key)
);
create index if not exists conversations_inbox_idx on conversations (workspace_id, status, last_message_at desc);
create index if not exists conversations_recent_idx on conversations (workspace_id, last_message_at desc);

create table if not exists messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references conversations(id) on delete cascade,
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  direction        text not null check (direction in ('in','out')),
  sent_by          text not null default 'contact' check (sent_by in ('contact','owner','agent')),
  external_id      text,               -- comment id or message id on the platform
  text             text not null,
  author_name      text,
  created_at       timestamptz not null default now()
);
create unique index if not exists messages_external_idx on messages (conversation_id, external_id) where external_id is not null;
create index if not exists messages_conversation_idx on messages (conversation_id, created_at);

create table if not exists drafts (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references conversations(id) on delete cascade,
  message_id       uuid references messages(id) on delete set null,  -- the message it answers
  text             text not null,
  final_text       text,
  model            text,
  confidence       real,
  status           text not null default 'pending' check (status in ('pending','sent','rejected','failed')),
  sent_external_id text,
  error            text,
  created_at       timestamptz not null default now(),
  decided_at       timestamptz
);
create index if not exists drafts_conversation_idx on drafts (conversation_id, status);

-- Workspace-scoped versions of the phase 1 tables.
alter table caption_drafts add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table weekly_plans   add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table reports        add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table action_log     add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
create index if not exists action_log_ws_idx on action_log (workspace_id, kind, created_at desc);
create index if not exists reports_ws_idx on reports (workspace_id, created_at desc);

alter table workspaces        enable row level security;
alter table workspace_members enable row level security;
alter table channels          enable row level security;
alter table conversations     enable row level security;
alter table messages          enable row level security;
alter table drafts            enable row level security;

-- Copies phase 1 comments (and their pending drafts) of one brand into a workspace's
-- inbox, once its Facebook Page / Instagram account are connected. Safe to run again.
create or replace function import_phase1_comments(p_workspace uuid, p_brand text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  c record;
  ch uuid;
  conv uuid;
  msg uuid;
  n integer := 0;
begin
  for c in select * from comments where brand_id = p_brand order by received_at loop
    select id into ch from channels
      where workspace_id = p_workspace and platform = c.platform and status = 'active'
      order by created_at limit 1;
    if ch is null then continue; end if;

    insert into conversations (workspace_id, channel_id, platform, kind, thread_key, contact_id, contact_name,
                               post_id, post_text, status, category, classification, decision_reason, error,
                               last_message_at, last_inbound_at, last_message_text, created_at)
    values (p_workspace, ch, c.platform, 'comment', c.external_id, c.author_id, c.author_name,
            c.post_id, c.post_text,
            case c.status when 'notify' then 'needs_owner' when 'rejected' then 'done' else c.status end,
            c.category, c.classification, c.decision_reason, c.error,
            c.received_at, c.received_at, c.text, c.received_at)
    on conflict (channel_id, kind, thread_key) do nothing
    returning id into conv;
    if conv is null then continue; end if;

    insert into messages (conversation_id, workspace_id, direction, sent_by, external_id, text, author_name, created_at)
    values (conv, p_workspace, 'in', 'contact', c.external_id, c.text, c.author_name, c.commented_at)
    returning id into msg;

    insert into drafts (conversation_id, message_id, text, final_text, model, confidence, status, sent_external_id, error, created_at, decided_at)
    select conv, msg, d.text, d.final_text, d.model, d.confidence, d.status, d.sent_reply_id, d.error, d.created_at, d.decided_at
    from reply_drafts d where d.comment_id = c.id;

    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function import_phase1_comments(uuid, text) from public, anon, authenticated;

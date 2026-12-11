-- Skedix agent, phase 1 schema.
-- Run this once in the Supabase SQL editor (or with `supabase db push`).
-- Row Level Security is ON with no policies: only the server (service role key) can read/write.

create extension if not exists "pgcrypto";

create table if not exists comments (
  id              uuid primary key default gen_random_uuid(),
  brand_id        text not null,
  platform        text not null check (platform in ('facebook','instagram')),
  external_id     text not null,
  post_id         text not null,
  parent_id       text,
  author_id       text,
  author_name     text,
  text            text not null,
  post_text       text,
  commented_at    timestamptz not null default now(),
  received_at     timestamptz not null default now(),
  category        text,
  faq_id          text,
  classification  jsonb,
  status          text not null default 'new'
                  check (status in ('new','pending_approval','auto_replied','replied','rejected','notify','ignored','error')),
  decision_reason text,
  error           text,
  unique (platform, external_id)
);
create index if not exists comments_brand_status_idx on comments (brand_id, status, received_at desc);

create table if not exists reply_drafts (
  id             uuid primary key default gen_random_uuid(),
  comment_id     uuid not null references comments(id) on delete cascade,
  text           text not null,
  final_text     text,
  model          text,
  confidence     real,
  status         text not null default 'pending'
                 check (status in ('pending','sent','rejected','failed')),
  sent_reply_id  text,
  error          text,
  created_at     timestamptz not null default now(),
  decided_at     timestamptz
);
create index if not exists reply_drafts_status_idx on reply_drafts (status, created_at desc);

create table if not exists caption_drafts (
  id          uuid primary key default gen_random_uuid(),
  brand_id    text not null,
  request     jsonb not null,
  result      jsonb not null,
  model       text,
  status      text not null default 'draft' check (status in ('draft','approved','discarded')),
  created_at  timestamptz not null default now()
);

create table if not exists weekly_plans (
  id          uuid primary key default gen_random_uuid(),
  brand_id    text not null,
  plan        jsonb not null,
  model       text,
  created_at  timestamptz not null default now()
);

create table if not exists reports (
  id            uuid primary key default gen_random_uuid(),
  brand_id      text not null,
  period_start  timestamptz not null,
  period_end    timestamptz not null,
  data          jsonb not null,
  report        jsonb not null,
  model         text,
  created_at    timestamptz not null default now()
);

-- Every message the agent sends to Meta is logged here, automatic or approved.
create table if not exists action_log (
  id          uuid primary key default gen_random_uuid(),
  brand_id    text not null,
  kind        text not null,
  ref_id      uuid,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists action_log_kind_idx on action_log (brand_id, kind, created_at desc);

alter table comments       enable row level security;
alter table reply_drafts   enable row level security;
alter table caption_drafts enable row level security;
alter table weekly_plans   enable row level security;
alter table reports        enable row level security;
alter table action_log     enable row level security;

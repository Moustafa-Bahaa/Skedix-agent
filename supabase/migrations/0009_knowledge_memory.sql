-- Skedix Agent, phase 5: what a workspace knows (knowledge), and what is worth remembering (memory).
--
-- Additive only: three new tables, one new column, one index and one function. Nothing
-- existing is changed, so the version that is live today keeps working after this runs.
-- Run once in the Supabase SQL editor BEFORE deploying the code that needs it.
-- (Without it the agent still writes drafts, but knows only what is in Settings and sends
-- nothing by itself, because it can't check the restricted topics.)

-- 1) Longer texts the owner adds. Kept as text; the parts that are searched are in knowledge_items.
create table if not exists knowledge_documents (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces(id) on delete cascade,
  title         text not null,
  content       text not null,
  source_ref    text,                                  -- where it came from: a link or a file name
  valid_from    timestamptz,
  valid_until   timestamptz,
  version       integer not null default 1,
  created_by    uuid,
  updated_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists knowledge_documents_workspace_idx on knowledge_documents (workspace_id, updated_at desc);
alter table knowledge_documents enable row level security;
grant select, insert, update, delete on knowledge_documents to service_role;

-- 2) One fact or rule per row, written by a person. The brand description, voice and FAQs stay in workspaces.brand.
create table if not exists knowledge_items (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references workspaces(id) on delete cascade,
  kind          text not null check (kind in ('product','pricing','policy','question','guideline','restricted_topic','document')),
  title         text not null,
  body          text not null default '',
  data          jsonb not null default '{}'::jsonb,    -- the structured part: price, currency, link, words
  terms         text[] not null default '{}',          -- the words it is found by (src/lib/words.ts makes them)
  source_type   text not null default 'owner' check (source_type in ('owner','import','document')), -- never a model
  source_ref    text,
  document_id   uuid references knowledge_documents(id) on delete cascade,
  position      integer,
  valid_from    timestamptz,
  valid_until   timestamptz,
  confirmed_at  timestamptz not null default now(),    -- when a person last said it is true
  version       integer not null default 1,
  created_by    uuid,
  updated_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check ((kind = 'document') = (document_id is not null))
);
create index if not exists knowledge_items_workspace_idx on knowledge_items (workspace_id, kind, updated_at desc);
create index if not exists knowledge_items_terms_idx on knowledge_items using gin (terms);
create index if not exists knowledge_items_document_idx on knowledge_items (document_id) where document_id is not null;
alter table knowledge_items enable row level security;
grant select, insert, update, delete on knowledge_items to service_role;

-- 3) Long-term memory: short notes a person chose to keep. Context, never facts to quote.
create table if not exists workspace_memories (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  text             text not null,
  conversation_id  uuid references conversations(id) on delete cascade, -- what it came from, if anything; goes with it
  created_by       uuid not null,
  expires_at       timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists workspace_memories_workspace_idx on workspace_memories (workspace_id, created_at desc);
create index if not exists workspace_memories_conversation_idx on workspace_memories (conversation_id) where conversation_id is not null;
create index if not exists workspace_memories_expiry_idx on workspace_memories (expires_at) where expires_at is not null;
alter table workspace_memories enable row level security;
grant select, insert, update, delete on workspace_memories to service_role;

-- 4) What a draft was written from: ids, titles and versions, never the texts.
alter table drafts add column if not exists sources jsonb;

-- 5) Customer memory is read from the conversations themselves; this finds one person's.
create index if not exists conversations_contact_idx on conversations (workspace_id, channel_id, contact_id) where contact_id is not null;

-- 6) Saves a document and its searchable parts together or not at all. No p_id: a new one.
--    Returns the document, or no rows when it isn't this workspace's or was changed meanwhile.
create or replace function save_knowledge_document(
  p_workspace uuid, p_id uuid, p_version integer, p_title text, p_content text, p_source_ref text,
  p_valid_from timestamptz, p_valid_until timestamptz, p_actor uuid, p_parts jsonb
) returns setof knowledge_documents
language plpgsql
set search_path = public
as $$
declare
  d knowledge_documents;
begin
  if p_id is null then
    insert into knowledge_documents (workspace_id, title, content, source_ref, valid_from, valid_until, created_by, updated_by)
    values (p_workspace, p_title, p_content, p_source_ref, p_valid_from, p_valid_until, p_actor, p_actor)
    returning * into d;
  else
    update knowledge_documents set
      title = p_title, content = p_content, source_ref = p_source_ref, valid_from = p_valid_from, valid_until = p_valid_until,
      version = version + 1, updated_by = p_actor, updated_at = now()
    where id = p_id and workspace_id = p_workspace and version = p_version
    returning * into d;
    if d.id is null then return; end if;
    delete from knowledge_items where document_id = d.id;
  end if;
  insert into knowledge_items (workspace_id, kind, title, body, terms, source_type, source_ref, document_id, position, valid_from, valid_until, version, created_by, updated_by)
  select d.workspace_id, 'document', d.title, p.body, p.terms, 'document', d.source_ref, d.id, p.position, d.valid_from, d.valid_until, d.version, d.created_by, d.updated_by
  from jsonb_to_recordset(p_parts) as p(position integer, body text, terms text[]);
  return next d;
end;
$$;
revoke all on function save_knowledge_document(uuid, uuid, integer, text, text, text, timestamptz, timestamptz, uuid, jsonb) from public, anon, authenticated;
grant execute on function save_knowledge_document(uuid, uuid, integer, text, text, text, timestamptz, timestamptz, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

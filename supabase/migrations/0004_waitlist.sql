-- Skedix Agent: people who asked to be told when subscriptions open.
-- Written only by the server (service role). Additive only.

create table if not exists waitlist (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  page        text,
  business    text,
  created_at  timestamptz not null default now()
);
create unique index if not exists waitlist_email_key on waitlist (lower(email));
alter table waitlist enable row level security;

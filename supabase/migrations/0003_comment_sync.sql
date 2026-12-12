-- Skedix Agent: read new comments from the Graph API on a timer.
-- Until the Meta app is published, Meta sends webhooks only for people with a
-- role on the app, but the API still returns every comment on the owner's posts.
-- synced_at is how far each channel has been read. Additive only.

alter table channels add column if not exists synced_at timestamptz;

# META-006 — bounded private-message recovery, first increment

Reviewed 2026-12-28. This branch is an **inactive read-only adapter**, not an enabled recovery feature.

## Evidence and constraints

The existing Facebook Login adapter already reads the Page conversations edge; `fetchUnansweredMessages` is a narrow transfer helper (recent messages in threads whose last author is the customer). It is not a general recovery mechanism. Do not reuse it as proof of complete message history.

Current official references (the public reference displayed v27.0; the application's default is v24.0, whose exact response must still be verified):

- https://developers.facebook.com/docs/graph-api/reference/page/conversations/ — Page token with messaging task, Messenger scopes `pages_manage_metadata`, `pages_read_engagement`, `pages_messaging`; linked Instagram professional account scopes `instagram_basic`, `instagram_manage_messages`, `pages_manage_metadata` and verified business. No time-based pagination on the outer edge.
- https://developers.facebook.com/docs/graph-api/reference/message — message IDs, creation times and sender/recipient fields; Instagram message details limited to the most recent 20. The reference's permissions spelling differs from the Page Conversations reference; verify the granted scopes and exact login/version with official evidence before activation.
- https://developers.facebook.com/docs/graph-api/overview/rate-limiting — endpoint and business-use-case limits; do not assume a nested field expansion costs only one unit of platform quota.

## First increment

`readMessageRecoveryPage` requests one page (10 threads, 20 visible messages each) with a fixed caller-supplied window of at most 24 hours. It does not follow URLs, infer missing parties, treat the linked Page as the Instagram account, download attachments or preserve raw message objects. It retains original message IDs, timestamps and direction. It returns a continuation cursor and explicit counters for gaps, invalid/unsupported messages and duplicates. Even a page without gaps is not evidence of complete history. It is text-only and not called by any production path.

## Next increments and activation gates

- Confirm actual version, permission/access-level and account mapping against approved test fixtures. A version mismatch, missing grant, unavailable folder, missing fields or a message outside the platform's visibility must be reported, not treated as an empty inbox.
- Define per-channel authorization, durable bounded checkpoints/gaps, overlap and race handling, request budgets and cooldowns. Do not use a timestamp as the outer Graph pagination cursor. Do not persist provider paging URLs or tokens.
- Store through the existing event engine with workspace ownership rechecked. Historical inbound/outbound and delayed live echoes must not trigger an automatic reply, reopen an answered thread incorrectly or create duplicate actions. Validate ordering, event retries and existing message history in isolated PostgreSQL before release.
- Keep webhook-first ingestion. No unconditional short-interval polling; require explicit enablement and owner approval for live API calls and any production change. Observe costs and incomplete coverage before widening rollout.
- Test different business types; creator accounts are an operational pilot only.

No schema, scheduler, provider, permissions, configuration, live external calls or sends are changed by this increment.

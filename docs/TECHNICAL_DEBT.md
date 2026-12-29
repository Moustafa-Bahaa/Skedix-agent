# Technical debt register

Baseline 2026-12-30: main 1ed01d609e589d6525c9a0f3f1f228540cf2ee42 (tree a9b93ae0dd6e230959a1a994172c0760a3ee7ccf). SKX-01–12 were inspected statically on bd29a961166cd22318e1c9c9233939e508ac1629; recheck on the implementation base. Phase 2 additions are implementer-reported, not independently reproduced here. Partial review, not security certification. No new blocking issue established in that review. No open item has a resolution commit yet.

Statuses: Unverified, Confirmed, Scheduled, In progress, Resolved, Rejected with rationale, Superseded. Scheduled does not mean fixed. Severity/confidence provisional where impact unverified. All items depend on current source review and relevant regression tests; migrations also require approved compatibility and rollback plan. Keep detailed security findings private.

| ID / severity / confidence / status | Evidence and impact | Smallest correction, risk, milestone and closure |
|---|---|---|
| SKX-01 P2 high Scheduled | src/modules/agent/runtime.ts:102–154 and src/modules/simulation/run.ts:155–182: separate loops can diverge | Phase 3/4 parity tests for shared decisions, limits, failure and accounting; extract only justified pure logic. High risk: preserve isolation and guards. |
| SKX-02 P2 high Scheduled | simulation/run.ts:119–151 and agent/planners.ts:29–82: limited simulation scope | Phase 3: document supported/unsupported paths, synthetic customer and memory cases; no real I/O. Medium risk. |
| SKX-03 P2 high Scheduled | runtime.ts:193 and simulation/run.ts:151: dynamic result type assertions | Next tool expansion: small typed helper with runtime validation; wrong-result tests. Medium risk; no generic framework. |
| SKX-04 P3 high Scheduled | modules/tools/gate.ts:22–38 and policy/settings.ts:61–69: conservative original/current settings | Phase 4: document and test enable/disable mid-run; preserve behavior. Low risk. |
| SKX-05 P2 high Scheduled | tests/architecture.test.ts:13–28: regex imports, incomplete structural coverage | Next focused maintenance: verify installed compiler API (pinned TypeScript 7.0.2 does not expose the classic createSourceFile API from its main entry, so a compatible approach has to be chosen first; no downgrade or new dependency without approval), add structural import/re-export/dynamic import/cycle fixtures; preserve existing guards. Medium risk. |
| SKX-06 P2 medium Scheduled | lib/db.ts:30–89,122–142: mixed domains/scoping; not proof of IDOR | Phase 3/5/7: audit callers and move cohesive operations when touched. High risk; scoped and transaction tests. |
| SKX-07 P2 high Scheduled | shared/types.ts:56–67 and lib/sync.ts:131–173: optional gap states | Before pilot: document legal combinations and validate legacy reads; stronger types if justified. High risk; preserve format and PR32 tests. |
| SKX-08 P2 medium Unverified | lib/sync.ts:105–109,137–173: storage deadline omitted | Before pilot or earlier if serious reproduction: synthetic DB latency, partial page recovery and exact-ID tests. High risk; data integrity first. |
| SKX-09 P2 high code/medium impact In progress | lib/meta/comments.ts:78,213: absent count treated as zero. Reproduced on 7dcb177 for missing and null, in sync and import | Fixed and verified locally on fix/skx09-comment-count; not merged. Only an explicit zero skips a post; tests/meta-comment-count.test.ts covers missing, null, zero, positive, deadline gaps, repeated Observe Mode sync and Facebook. Mock measurement: 8 posts without a count cost 9 calls instead of 1. Meta documents the field but not when it may be absent; live behavior unverified. Resolve with the merge revision after independent review. |
| SKX-10 P2 high Scheduled | lib/db.ts:83–89: separate workspace/membership writes | Before public onboarding: atomic scoped operation; failure rollback, duplicates, auth tests. High risk; approved SQL only. |
| SKX-11 P2 high Scheduled | modules/jobs/worker.ts:73–92 and lib/job-store.ts:52–55: reported result can differ from accepted settlement | Before Analytics: distinguish handler completion, durable settlement and unknown/lost lease. Stale-worker/failure tests without unsafe retries. Medium risk. |
| SKX-12 P3 high Scheduled | app/(app)/inbox/List.tsx:53–124: mixed UI responsibilities | Phase 5: cohesive extraction only if useful; pagination/refresh/selection/bulk tests. Low-medium risk. |

## Phase 2 additions (reported at 1ed01d6; verify before implementation)

| ID / provisional severity / status | Evidence and impact | Trigger, smallest correction and closure |
|---|---|---|
| KB-01 P2 Scheduled | D-21 validity markers encode draft/archive states | Before retiring compatibility: explicit status migration, lossless dates, legacy/rollback tests. High risk. |
| KB-02 P2 Confirmed | Source validation and delivery are separate by code review; race not reproduced | Before automated delivery: reproduce and bind current source validity to reservation; acknowledge external send boundary. High risk. |
| KB-03 P2 Scheduled | Concurrent duplicate document check/insert | Next relevant migration: scoped normalized hash constraint, simultaneous inserts and existing duplicate plan. Medium risk. |
| KB-04 P2 Scheduled | open-points enforced-mode fixture uses obsolete private reply setup | Before enforcement: valid reservation fixture and enforced tests; never weaken enforcement. Low risk. |
| KB-05 P2 Scheduled | Fixed knowledge list/candidate limits | Before large-catalog pilot: measure recall/truncation, bounded paging and query plans. Medium risk. |
| KB-06 P2 Scheduled | Word-list aliases and shipping wording limits | Before provider activation: approved evaluation corpus, conflict/missing/conditions cases; change retrieval only if measured. Medium risk. |
| KB-07 P2 Scheduled | Stand-in models only | Before real AI: privacy/provider terms, cost limits, approved evaluation, human refund review. High risk. |
| KB-08 P2 Scheduled | Older form cannot preserve structured fields | Keep guarded read-only fallback available privately; verify before rollback, prefer fix-forward, retire unsafe targets. High risk. |

## Existing release and verification backlog

- SYNC-01 (P2, reported, before pilot): seven-day abandonment elapsed since first refusal; outages do not pause it. Verify intermittent errors/recovery and observable policy.
- SYNC-02 (P2, reported, before pilot): retired/unseen posts, historical misses, older replies and workspace transfer limitations; new comments after an old post's final read depend on webhooks alone. See the PR #32 limits in [HANDOFF](HANDOFF.md). Evaluate bounded recovery and live delivery; historical import requires separate approval.
- OPS-01 (P2, unverified current impact, before pilot): reproduce reported job-claim deadlock before SQL changes; CI/branch checks and alerts need review.
- VERIFY-01 (unverified coverage): SQL proposals, grants/RLS, lifecycle/recovery, approval/outbound, provider adapters, dependencies/build/lockfile, dead code, accessibility, tests, metrics/performance. Complete relevant reviews before associated activation; escalate newly proven P0/P1 immediately.
- RELEASE-01 (release gate): Meta review and non-role delivery, Facebook inbound, provider privacy and historical data review, restore/backup, hosting/cost and commercial requirements. Before pilot/first customer, verify one real manual reply and one real hide on the owner's own test comment, with separate explicit approval and no automatic actions; existing smoke tests do not establish this. No activation without approval.

## Carried-forward release obligations (not closed)

Source: backend review of 27 December and [SECURITY](SECURITY.md), as retained at main 1ed01d6. Status Unverified means closure is not established, not that the issue was independently reproduced. Reconcile each with current code and deployment evidence; do not postpone any newly confirmed P0/P1. Existing migration reservations are not authorization to apply SQL.

| Original IDs / status | Obligation and trigger | Closure evidence |
|---|---|---|
| M1, M2, L4, L5 — Unverified | Before automatic replies: reply limits and prevention of conflicting replies by two people; M1/L4 previously identified as requiring migration | Verify current policy, concurrent sends and atomic limits; approved migration if needed; exact-ID and concurrency regression tests |
| M4 — Unverified | Daily model cost cap per workspace before real AI/customer use; reduced inbox-triggered sync is only partial mitigation | Verify current provider quota and fail-safe daily budget with concurrent requests and reset tests |
| M6, M7, M8 — Unverified | Before first customer: daily task, model timeout, alerting | Verify scheduled task, bounded provider execution and actionable alerts with failure/retry tests |
| M11, L3, L14 — Unverified | Review migration record and DB constraints at first migration after 0014; reconcile existing reservations | Verify applied history, constraints, compatible migration and rollback on isolated PostgreSQL before owner-approved SQL |
| M5, M9, L1, L2, L6, L7, L9, L11 — Unverified | Original low-priority metrics/improvements scheduled after initial launch; revalidate scope before then | Recover original review details, verify each item, assign individual owner/milestone and acceptance evidence; escalate earlier if warranted |
| SEC-01 — Unverified | SECURITY item 6: before first customer/real customer AI, paid Gemini if Gemini is selected, or an explicitly approved alternative with verified commercial privacy/data-use terms. No purchase implied; free-tier customer-data use must remain disabled | Owner-approved provider, documented privacy/retention terms, cost limits and isolated quality evaluation (KB-07) |
| SEC-02 — Unverified | SECURITY items 4–5: before pilot/customer-data activation, define retention and complete deletion within published commitment (30 days); cover inbox, related records and backups | Approved policy consistent with actual behavior; synthetic deletion and retention verification; separate permission for production changes |
| SEC-03 — Unverified | SECURITY items 9–10 and D-13: successful deployment occurred; decide retention/deletion of backup_phase0, stored backups and restore copies now, before pilot; no automatic deletion | Owner-approved retention/restore plan, deletion scope and verification; explicit approval for destructive action |
| SEC-04 — Unverified | SECURITY item 2: full script CSP compatible with Next.js before commercial launch; earlier if risk requires | Review script sources; test policy and browser functionality, avoid unsafe blanket exceptions |
| SEC-05 — Unverified | Remaining open SECURITY items: action-log integrity (3), rate-limit failure policy (7), trusted proxy headers before hosting change (8); verify current registration/preview restrictions (1,11) | Reconcile current evidence; test appropriate trust boundaries before affected activation; do not infer closure from historical report |

- DOC-01 (P3, Scheduled): reconcile pre-release status statements in SECURITY, PRODUCTION_READINESS, DEPLOY_PLAN and EXECUTION_STATUS in a focused documentation follow-up; preserve historical evidence. 
- OPS-02 (P2, Scheduled): preserve Vercel measurement targets from [DEPLOY_PLAN](DEPLOY_PLAN.md): under 5 GB-Hrs/day, investigate above 8, review January 20 before January 27 limit change. Recheck actual current limits and usage; no billing changes without approval.

Update evidence/revision, confidence, severity, status, impact, risk, trigger, verification and resolution commit when acting. Merge duplicate entries, do not silently drop historical findings. Keep private reports outside the public repo. Review at phase start/end and pilot/launch.

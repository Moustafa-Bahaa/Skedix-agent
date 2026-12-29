# Technical debt register

Baseline 2026-12-30: main 1ed01d609e589d6525c9a0f3f1f228540cf2ee42 (tree a9b93ae0dd6e230959a1a994172c0760a3ee7ccf). SKX-01–12 were inspected statically on bd29a961166cd22318e1c9c9233939e508ac1629; recheck on the implementation base. Phase 2 additions are implementer-reported, not independently reproduced here. Partial review, not security certification. No new blocking issue established in that review. No open item has a resolution commit yet.

Statuses: Unverified, Confirmed, Scheduled, In progress, Resolved, Rejected with rationale, Superseded. Scheduled does not mean fixed. Severity/confidence provisional where impact unverified. All items depend on current source review and relevant regression tests; migrations also require approved compatibility and rollback plan. Keep detailed security findings private.

| ID / severity / confidence / status | Evidence and impact | Smallest correction, risk, milestone and closure |
|---|---|---|
| SKX-01 P2 high Scheduled | src/modules/agent/runtime.ts:102–154 and src/modules/simulation/run.ts:155–182: separate loops can diverge | Phase 3/4 parity tests for shared decisions, limits, failure and accounting; extract only justified pure logic. High risk: preserve isolation and guards. |
| SKX-02 P2 high Scheduled | simulation/run.ts:119–151 and agent/planners.ts:29–82: limited simulation scope | Phase 3: document supported/unsupported paths, synthetic customer and memory cases; no real I/O. Medium risk. |
| SKX-03 P2 high Scheduled | runtime.ts:193 and simulation/run.ts:151: dynamic result type assertions | Next tool expansion: small typed helper with runtime validation; wrong-result tests. Medium risk; no generic framework. |
| SKX-04 P3 high Scheduled | modules/tools/gate.ts:22–38 and policy/settings.ts:61–69: conservative original/current settings | Phase 4: document and test enable/disable mid-run; preserve behavior. Low risk. |
| SKX-05 P2 high Scheduled | tests/architecture.test.ts:13–28: regex imports, incomplete structural coverage | Next focused maintenance: verify installed compiler API, add structural import/re-export/dynamic import/cycle fixtures; preserve existing guards. Medium risk. |
| SKX-06 P2 medium Scheduled | lib/db.ts:30–89,122–142: mixed domains/scoping; not proof of IDOR | Phase 3/5/7: audit callers and move cohesive operations when touched. High risk; scoped and transaction tests. |
| SKX-07 P2 high Scheduled | shared/types.ts:56–67 and lib/sync.ts:131–173: optional gap states | Before pilot: document legal combinations and validate legacy reads; stronger types if justified. High risk; preserve format and PR32 tests. |
| SKX-08 P2 medium Unverified impact | lib/sync.ts:105–109,137–173: storage deadline omitted | Before pilot or earlier if serious reproduction: synthetic DB latency, partial page recovery and exact-ID tests. High risk; data integrity first. |
| SKX-09 P2 high code/medium impact Scheduled | lib/meta/comments.ts:78,213: absent count treated as zero | Next small maintenance: verify platform contract; mock omitted/zero/positive count in sync and import, measure calls. Medium risk; preserve gap recovery. |
| SKX-10 P2 high Scheduled | lib/db.ts:83–89: separate workspace/membership writes | Before public onboarding: atomic scoped operation; failure rollback, duplicates, auth tests. High risk; approved SQL only. |
| SKX-11 P2 high Scheduled | modules/jobs/worker.ts:73–92 and lib/job-store.ts:52–55: reported result can differ from accepted settlement | Before Analytics: distinguish handler completion, durable settlement and unknown/lost lease. Stale-worker/failure tests without unsafe retries. Medium risk. |
| SKX-12 P3 high Scheduled | app/(app)/inbox/List.tsx:53–124: mixed UI responsibilities | Phase 5: cohesive extraction only if useful; pagination/refresh/selection/bulk tests. Low-medium risk. |

## Phase 2 additions (reported at 1ed01d6; verify before implementation)

| ID / provisional severity / status | Evidence and impact | Trigger, smallest correction and closure |
|---|---|---|
| KB-01 P2 Scheduled | D-21 validity markers encode draft/archive states | Before retiring compatibility: explicit status migration, lossless dates, legacy/rollback tests. High risk. |
| KB-02 P2 Unverified | Source validation and delivery are separate | Before automated delivery: reproduce and bind current source validity to reservation; acknowledge external send boundary. High risk. |
| KB-03 P2 Scheduled | Concurrent duplicate document check/insert | Next relevant migration: scoped normalized hash constraint, simultaneous inserts and existing duplicate plan. Medium risk. |
| KB-04 P2 Scheduled | open-points enforced-mode fixture uses obsolete private reply setup | Before enforcement: valid reservation fixture and enforced tests; never weaken enforcement. Low risk. |
| KB-05 P2 Scheduled | Fixed knowledge list/candidate limits | Before large-catalog pilot: measure recall/truncation, bounded paging and query plans. Medium risk. |
| KB-06 P2 Scheduled | Word-list aliases and shipping wording limits | Before provider activation: approved evaluation corpus, conflict/missing/conditions cases; change retrieval only if measured. Medium risk. |
| KB-07 P2 Scheduled (release gate) | Stand-in models only | Before real AI: privacy/provider terms, cost limits, approved evaluation, human refund review. High risk. |
| KB-08 P2 Scheduled (rollback gate) | Older form cannot preserve structured fields | Keep guarded read-only fallback available privately; verify before rollback, prefer fix-forward, retire unsafe targets. High risk. |

## Existing release and verification backlog

- SYNC-01 (P2, reported, before pilot): seven-day abandonment elapsed since first refusal; outages do not pause it. Verify intermittent errors/recovery and observable policy.
- SYNC-02 (P2, reported, before pilot): retired/unseen posts, historical misses, older replies and workspace transfer limitations. Evaluate bounded recovery and live delivery; historical import requires separate approval.
- OPS-01 (P2, unverified current impact, before pilot): reproduce reported job-claim deadlock before SQL changes; CI/branch checks and alerts need review.
- VERIFY-01 (unverified coverage): SQL proposals, grants/RLS, lifecycle/recovery, approval/outbound, provider adapters, dependencies/build/lockfile, dead code, accessibility, tests, metrics/performance. Complete relevant reviews before associated activation; escalate newly proven P0/P1 immediately.
- RELEASE-01 (release gate): Meta review and non-role delivery, Facebook inbound, provider privacy and historical data review, restore/backup, hosting/cost and commercial requirements. No activation without approval.

Update evidence/revision, confidence, severity, status, impact, risk, trigger, verification and resolution commit when acting. Merge duplicate entries, do not silently drop historical findings. Keep private reports outside the public repo. Review at phase start/end and pilot/launch.

# Execution tracker — ChatGPT / Claude

**2026-12-29:** the stack below (#20 to #28) and message recovery are integrated with `main` after PR #29 (observe mode) on the local
branch `integration/phase-0-observe-recovery`. See HANDOFF.md. The rest of this page is the state of the day before.

Updated 2026-12-28 (Africa/Cairo). Verified main: `8034331`. Production unchanged according to independent Validation 007.

This tracker supersedes historical status in HANDOFF.md for the current workstream. HANDOFF.md is left unchanged here to avoid the known overlap with the separate documentation PR #19; reconcile documentation before merging that PR.

| Task | Status | Next action |
|---|---|---|
| REL-001 | INVESTIGATING | Complete release reconciliation. |
| META-005 | REVIEW_PENDING | PR #20 final commit verified; channel health and live checks remain. |
| META-001 | INVESTIGATING | Verify login-specific delivery and permissions before approved live testing. |
| AI-001 | INVESTIGATING | Existing provider unchanged during development; provider privacy and real-data gate remain. |
| REL-004 | BLOCKED_EXTERNAL | 24h measurement due 29 December 14:07 Cairo. |
| META-006 | INVESTIGATING | Verify official conversation retrieval constraints and design bounded recovery. |

## Current release stack

| PR / branch | Independent validation |
|---|---|
| #20 — fix/meta-webhook-diagnostics | Final commit verified; 651/651 memory and PostgreSQL tests. |
| #21 — fix/meta-message-validation | Final commit verified; 657/657 on both. |
| #22 — fix/agent-log-privacy | Final commit verified; 660/660 on both. |
| #23 — fix/agent-retry-telemetry | Final commit verified; 663/663 on both. |
| fix/scheduler-observability | Validation 007: 667/667 on both, seven additional probes per environment; typecheck/build/secret scan passed. Final remote commit check pending. |

Validation 007 patch SHA-256: `50f19059f56b6a96c162e931fd5a49d154a02aaecc08e59d0287ef8b53504497`.
Implementation and tests are unchanged from the validated patch; documentation is updated separately. Broader low-priority telemetry refinements remain tracked privately. No claim of application-wide privacy or commercial readiness.

Instagram field/value messages remain diagnostic-only pending verification of the actual login-specific schema. Sources: https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram/ and https://developers.facebook.com/documentation/instagram-platform/webhooks/examples.

## Product direction and release gates

- Industry-neutral shared agent runtime; creator pages are an operational pilot, not the product benchmark. Isolated commerce, services and creator scenario evaluations are required.
- Live Meta delivery/compatibility and permissions, provider privacy, operational measurement and owner approval remain release gates.
- No automatic private-message replies until the relevant gates pass.
- No merge, deployment, production settings change, migration, billing activation or live external action without explicit owner authorization.
- Coordination: PR #19. Keep detailed security findings out of the public repository.

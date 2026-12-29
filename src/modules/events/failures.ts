import { AppError, DatabaseError, PlatformError } from "@/shared/errors";
import { reason } from "@/shared/log";

/** What kind of failure stopped an event, and whether trying again can help. */
export type FailureKind = "invalid" | "permission" | "platform" | "rate_limited" | "database" | "service" | "refused" | "interrupted" | "internal";

export interface Failure {
  kind: FailureKind;
  retryable: boolean;
  message: string;
  /** How long whoever refused us wants to be left alone, when we know. */
  waitMs?: number;
}

/** Meta counts calls over a rolling hour; asking again sooner only makes it longer. */
const RATE_LIMIT_WAIT_MS = 20 * 60_000;
/** A model or Telegram that says "too many requests". The free model plan counts by minute and by day. */
const QUOTA_WAIT_MS = 10 * 60_000;

/** A terminal erasure refusal, never a retry or a user-visible raw database error. */
export const isDeletedMessageFailure = (err: unknown): boolean => err instanceof DatabaseError && err.code === "SK005";

export function classifyFailure(err: unknown): Failure {
  const message = reason(err, 1000);
  const fail = (kind: FailureKind, retryable: boolean, waitMs?: number): Failure => ({ kind, retryable, message, ...(waitMs ? { waitMs } : {}) });
  if (err instanceof PlatformError && err.rateLimited) return { ...fail("rate_limited", true), waitMs: RATE_LIMIT_WAIT_MS };
  if (err instanceof PlatformError) return err.permission ? fail("permission", false) : fail("platform", !err.gone && !err.refused);
  // 22: a value the column can't hold. 23: a broken rule (missing parent, duplicate). The same row fails again.
  if (isDeletedMessageFailure(err)) return { kind: "refused", retryable: false, message: "message deleted" };
  // SK004 can be an ownership conflict, not just a stale generation. Retry only after an explicit scoped re-read.
  if (err instanceof DatabaseError && err.code === "SK004") return { kind: "refused", retryable: false, message: "message identity or connection changed" };
  // SK006: the database only takes private replies and drafts through lib/message-work.ts (message_lifecycle_enforce.sql).
  if (err instanceof DatabaseError && err.code === "SK006") return { kind: "refused", retryable: false, message: "private message write without its version" };
  if (err instanceof DatabaseError && err.code === "40P01") return { kind: "database", retryable: true, message: "database transaction conflicted" };
  if (err instanceof DatabaseError) return fail("database", !/^2[23]/.test(err.code ?? ""));
  if (err instanceof AppError) return fail("refused", false);
  const status = (err as { status?: unknown } | null)?.status; // the model providers' errors carry one
  if (status === 401 || status === 403) return fail("permission", false);
  if (typeof status === "number") return fail("service", status === 408 || status === 429 || status >= 500, status === 429 ? QUOTA_WAIT_MS : undefined);
  return fail("internal", true);
}

/** Wait before try number n+1. The first retry may come at once: Meta delivers again on its own schedule. */
const WAIT_MINUTES = [0, 1, 5, 30, 180];
export const MAX_ATTEMPTS = WAIT_MINUTES.length + 1;

/** When a failed event may be tried again; null when it had enough chances. */
export function nextAttempt(attempts: number, now = Date.now()): string | null {
  const wait = WAIT_MINUTES[attempts - 1];
  return wait === undefined ? null : new Date(now + wait * 60_000).toISOString();
}

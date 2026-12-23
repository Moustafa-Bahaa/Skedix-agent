import { AppError, DatabaseError, PlatformError } from "@/shared/errors";

/** What kind of failure stopped an event, and whether trying again can help. */
export type FailureKind = "invalid" | "permission" | "platform" | "database" | "service" | "refused" | "interrupted" | "internal";

export interface Failure {
  kind: FailureKind;
  retryable: boolean;
  message: string;
}

export function classifyFailure(err: unknown): Failure {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
  const fail = (kind: FailureKind, retryable: boolean): Failure => ({ kind, retryable, message });
  if (err instanceof PlatformError) return err.permission ? fail("permission", false) : fail("platform", !err.gone && !err.refused);
  // 22: a value the column can't hold. 23: a broken rule (missing parent, duplicate). The same row fails again.
  if (err instanceof DatabaseError) return fail("database", !/^2[23]/.test(err.code ?? ""));
  if (err instanceof AppError) return fail("refused", false);
  const status = (err as { status?: unknown } | null)?.status; // the model providers' errors carry one
  if (status === 401 || status === 403) return fail("permission", false);
  if (typeof status === "number") return fail("service", status === 408 || status === 429 || status >= 500);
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

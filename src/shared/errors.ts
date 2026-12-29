import { log, redact } from "./log";

/**
 * What an API answer's `code` can be. Part of the API: a code may be added, but never renamed or
 * given another meaning. `error` beside it stays a sentence in Arabic, for whoever has no words
 * of their own; the screens have theirs in i18n/text/errors.ts.
 */
export const ERROR_CODES = [
  // who is asking
  "sign_in_required", "no_workspace", "signups_closed", "admin_required", "not_a_member", "forbidden",
  // what was asked
  "invalid_request", "not_found", "gone", "conflict", "limit_reached", "rate_limited",
  // replies and approvals
  "reply_empty", "reply_window_closed", "comment_gone", "comments_only", "nothing_to_answer", "draft_already_handled", "draft_changed", "draft_outdated", "message_deleted", "conversation_changed",
  "already_sent", "send_in_progress", "send_unknown", "hide_not_recorded", "hide_in_progress", "hide_unknown", "hide_unsaved", "approval_role_required", "approval_expired", "approval_already_decided", "approval_changed",
  // knowledge, notes, rules
  "knowledge_changed", "knowledge_limit", "documents_limit", "document_duplicate", "knowledge_state", "notes_limit", "note_has_personal_data", "date_in_past", "kind_not_convertible", "autonomy_unavailable",
  // the team and the workspace
  "assignee_not_member", "assignment_unavailable", "slug_taken", "slug_invalid", "invalid_email", "job_not_retryable", "job_already_finished",
  // connections
  "channel_elsewhere", "page_moved", "page_busy", "channel_not_connected", "platform_permission", "platform_busy", "platform_failed", "reply_check_failed", "connect_expired", "connect_cancelled", "connect_no_code", "connect_no_pages", "connect_partial",
  "telegram_not_ready", "not_configured",
  // switched off (observe mode)
  "ai_disabled", "automation_disabled",
  // ours
  "internal",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export type ErrorParams = Record<string, string | number>;

const CODE_OF_STATUS: Record<number, ErrorCode> = { 400: "invalid_request", 401: "sign_in_required", 403: "forbidden", 404: "not_found", 409: "conflict", 410: "gone", 429: "rate_limited", 502: "platform_failed" };

/**
 * How things fail, for the whole app.
 *
 * An AppError's message is written for the person using Skedix: routes show it as it is,
 * with its status. Anything else is a fault of ours: it is logged, and the person gets a
 * general message, so database and configuration details never reach a browser.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Stable, for programs and for the screens' own wording: see ErrorCode. */
    public readonly errorCode: ErrorCode = CODE_OF_STATUS[status] ?? "invalid_request",
    /** What the message names: an account, a limit. */
    public readonly params?: ErrorParams,
  ) {
    super(message);
  }
}

/** Not there, or not this workspace's: the caller can't tell which. */
export class NotFoundError extends AppError {
  constructor(message = "مش موجود، أو مش تبع مساحة العمل دي") {
    super(404, message, "not_found");
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code: ErrorCode = "conflict", params?: ErrorParams) {
    super(409, message, code, params);
  }
}

/** The workspace doesn't have the page any more: it moved to another one, or it was disconnected. Nothing was sent. */
export class PageNotLiveError extends ConflictError {
  constructor(code: "page_moved" | "channel_not_connected") {
    super(code === "page_moved" ? "الصفحة دي اتنقلت لمساحة عمل تانية. المحادثات القديمة هنا للقراءة بس." : "الصفحة دي مش مربوطة دلوقتي. اربطها تاني من الحسابات المربوطة.", code);
  }
}

/** What an adapter can say about a failed call, whatever the platform is. */
export interface PlatformFailure {
  /** The call certainly changed nothing there. False: it may have gone through. */
  certainlyNotSent?: boolean;
  /** What we asked for was deleted, or can't be seen any more. */
  gone?: boolean;
  /** The request itself was refused (a bad id or page marker): repeating it won't help. */
  refused?: boolean;
  /** The connection lacks a permission, or has expired: the account must be connected again. */
  permission?: boolean;
  /** We asked too much in too short a time: the platform wants to be left alone for a while. */
  rateLimited?: boolean;
}

/** A social platform refused a call, or never answered it. */
export class PlatformError extends AppError {
  readonly certainlyNotSent: boolean;
  readonly gone: boolean;
  readonly refused: boolean;
  readonly permission: boolean;
  readonly rateLimited: boolean;
  constructor(message: string, f: PlatformFailure = {}, params?: ErrorParams) {
    super(502, redact(message), f.permission ? "platform_permission" : f.rateLimited ? "platform_busy" : "platform_failed", params);
    this.certainlyNotSent = f.certainlyNotSent ?? true;
    this.gone = f.gone ?? false;
    this.refused = f.refused ?? false;
    this.permission = f.permission ?? false;
    this.rateLimited = f.rateLimited ?? false;
  }
}

/** True when a failed send certainly posted nothing. Errors from our own checks come before any request. */
export const certainlyNotSent = (err: unknown) => (err instanceof PlatformError ? err.certainlyNotSent : true);
export const isGone = (err: unknown) => err instanceof PlatformError && err.gone;

export class DatabaseError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(`[db] ${message}`);
  }
}

const PLATFORM_SAID = {
  platform_permission: "الحساب محتاج يتربط تاني من الحسابات المربوطة.",
  platform_busy: "ميتا طالبة نهدّي شوية. جرّب تاني بعد دقايق.",
  platform_failed: "ميتا رفضت الطلب أو ماردتش. جرّب تاني بعد شوية.",
};

/** What to tell the person about any error. Faults of ours are logged here, under `where`. */
export function publicError(err: unknown, where: string): { status: number; message: string; code: ErrorCode; params?: ErrorParams } {
  if (err instanceof PlatformError) {
    log.warn(`[${where}] the platform`, { why: err.message });
    return { status: err.status, message: PLATFORM_SAID[err.errorCode as keyof typeof PLATFORM_SAID] ?? PLATFORM_SAID.platform_failed, code: err.errorCode, params: err.params }; // its own words are for us
  }
  if (err instanceof AppError) return { status: err.status, message: err.message, code: err.errorCode, params: err.params };
  log.error(`[${where}]`, err);
  return { status: 500, message: "حصلت مشكلة عندنا، جرّب تاني بعد شوية", code: "internal" };
}

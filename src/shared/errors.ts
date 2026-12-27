import { log } from "./log";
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
  ) {
    super(message);
  }
}

/** Not there, or not this workspace's: the caller can't tell which. */
export class NotFoundError extends AppError {
  constructor(message = "مش موجود، أو مش تبع مساحة العمل دي") {
    super(404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, message);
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
  constructor(message: string, f: PlatformFailure = {}) {
    super(502, message);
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

/** What to tell the person about any error. Faults of ours are logged here, under `where`. */
export function publicError(err: unknown, where: string): { status: number; message: string } {
  if (err instanceof AppError) return { status: err.status, message: err.message };
  log.error(`[${where}]`, err);
  return { status: 500, message: "حصلت مشكلة عندنا، جرّب تاني بعد شوية" };
}

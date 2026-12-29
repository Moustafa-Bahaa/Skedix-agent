import { z } from "zod";
import { MAX_ATTEMPTS, type Failure } from "@/modules/events/failures";
import type { JobRow } from "@/shared/types";

/** What kinds of work there are, and how each is tried again. Pure: no database, no clock of its own. */

const id = z.uuid();
const MINUTE = 60_000;

interface JobType<P> {
  payload: z.ZodType<P>;
  /** Lower goes first. Waiting a minute is worth one point (see claim_jobs). */
  priority: number;
  /** Tries in all, the first one included. */
  attempts: number;
  /** Wait after the first failure. It doubles each time, up to `max`. */
  wait: number;
  max: number;
  /** What makes two jobs the same job. */
  key(p: P): string;
  /** Heavy work: one at a time in a workspace, so limits per hour and per minute mean something. */
  alone?: true;
}
const type = <P>(t: JobType<P>) => t;

export const JOB_TYPES = {
  /** Carry out an approval that was given, when the request it was given in didn't get to it. */
  execute_approval: type({ payload: z.strictObject({ approvalId: id }), priority: 10, attempts: 5, wait: MINUTE, max: 30 * MINUTE, key: (p) => p.approvalId }),
  /** Tell the owner something on Telegram that could not be delivered at once. */
  send_notification: type({
    payload: z.strictObject({ about: z.enum(["needs_owner", "send_unknown"]), conversationId: id }),
    priority: 20, attempts: 6, wait: MINUTE, max: 60 * MINUTE, key: (p) => `${p.about}:${p.conversationId}`,
  }),
  /** Put an event in the inbox that was written down but didn't get there. */
  process_event: type({ payload: z.strictObject({ eventId: id }), priority: 30, attempts: MAX_ATTEMPTS, wait: MINUTE, max: 180 * MINUTE, key: (p) => p.eventId, alone: true }),
  /** Read a channel's new comments, and work through its queue. */
  sync_comments: type({ payload: z.strictObject({ channelId: id }), priority: 40, attempts: 6, wait: 4 * MINUTE, max: 60 * MINUTE, key: (p) => p.channelId, alone: true }),
  /** Look for answers written outside Skedix in the threads that wait for a person. `slot` is the half hour it is for. */
  check_answered: type({ payload: z.strictObject({ channelId: id, slot: z.string() }), priority: 45, attempts: 2, wait: 5 * MINUTE, max: 20 * MINUTE, key: (p) => `${p.channelId}:${p.slot}`, alone: true }),
  /** Run the agent again on a message it failed on. */
  run_agent: type({ payload: z.strictObject({ conversationId: id, messageId: id }), priority: 50, attempts: 5, wait: 5 * MINUTE, max: 120 * MINUTE, key: (p) => p.messageId, alone: true }),
  /**
   * Not `alone`: it is one call to the model, and reading comments must not wait for it. A model that doesn't
   * answer is let go after 90 seconds (lib/llm), so four tries over three and a half hours cost 6 minutes at most.
   */
  scheduled_report: type({ payload: z.strictObject({ slot: z.string() }), priority: 70, attempts: 4, wait: 30 * MINUTE, max: 240 * MINUTE, key: (p) => p.slot }),
  /**
   * Read back private messages that no webhook brought (modules/recovery). Not `alone`, so that comments don't wait for it: the
   * database lets one scan at a time have a page. One try: it notes its own failures and when to go on.
   */
  recover_messages: type({ payload: z.strictObject({ channelId: id }), priority: 75, attempts: 1, wait: 30 * MINUTE, max: 60 * MINUTE, key: (p) => p.channelId }),
  /** Bring a channel's name up to date, and find out whether its connection still works. */
  refresh_channel: type({ payload: z.strictObject({ channelId: id, slot: z.string() }), priority: 80, attempts: 4, wait: 30 * MINUTE, max: 240 * MINUTE, key: (p) => `${p.channelId}:${p.slot}` }),
};
export type JobTypeName = keyof typeof JOB_TYPES;
export type PayloadOf<T extends JobTypeName> = z.infer<(typeof JOB_TYPES)[T]["payload"]>;

export const isJobType = (t: string): t is JobTypeName => Object.hasOwn(JOB_TYPES, t);

/** Longer than any route may run (300s): after this, whoever took the job is gone. */
export const LEASE_SECONDS = 6 * 60;

export interface JobSpec<T extends JobTypeName = JobTypeName> {
  workspaceId: string;
  type: T;
  payload: PayloadOf<T>;
  runAt?: Date;
  /** Never again for the same key, even after it is done. For scheduled times. */
  once?: boolean;
}

/** The row a job starts as. Throws on a payload that doesn't fit its type. */
export function jobRow<T extends JobTypeName>({ workspaceId, type: name, payload, runAt, once }: JobSpec<T>) {
  const t = JOB_TYPES[name] as unknown as JobType<PayloadOf<T>>;
  const p = t.payload.parse(payload);
  return {
    workspace_id: workspaceId, type: name, payload: p, priority: t.priority, dedupe_key: `${name}:${workspaceId}:${t.key(p)}`, once: once ?? false,
    concurrency_key: t.alone ? `workspace:${workspaceId}` : null, max_attempts: t.attempts, run_at: runAt?.toISOString() ?? null,
  };
}

/** How long to wait after try number `attempts` failed. `jitter` (0 to 1) spreads out jobs that failed together. */
export function retryDelay(name: JobTypeName, attempts: number, failure: Pick<Failure, "waitMs">, jitter: number): number {
  const { wait, max } = JOB_TYPES[name];
  const backoff = Math.min(wait * 2 ** (attempts - 1), max);
  return Math.round(Math.max(backoff, failure.waitMs ?? 0) * (1 + jitter * 0.2)); // a limit that was named is never cut short
}

/** Stops trying, or waits as told, whatever the error looks like. */
export class JobError extends Error {
  constructor(readonly failure: Failure) {
    super(failure.message);
  }
}

export const mayRetry = (j: Pick<JobRow, "attempts" | "max_attempts">, f: Pick<Failure, "retryable">) => f.retryable && j.attempts < j.max_attempts;

import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "./env";
import type { IncomingComment } from "./meta/webhook";

export const QUEUE_COMMENTS = "comments";
export const QUEUE_REPORTS = "reports";

export interface CommentJob {
  brandId: string;
  comment: IncomingComment;
}

export interface ReportJob {
  brandId: string;
}

let connection: IORedis | null = null;

/** Upstash works with a `rediss://` URL. BullMQ needs maxRetriesPerRequest: null. */
export function redis(): IORedis {
  if (!connection) {
    connection = new IORedis(env().REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
  }
  return connection;
}

let commentsQueue: Queue<CommentJob> | null = null;
let reportsQueue: Queue<ReportJob> | null = null;

export function commentQueue() {
  if (!commentsQueue) commentsQueue = new Queue<CommentJob>(QUEUE_COMMENTS, { connection: redis() });
  return commentsQueue;
}

export function reportQueue() {
  if (!reportsQueue) reportsQueue = new Queue<ReportJob>(QUEUE_REPORTS, { connection: redis() });
  return reportsQueue;
}

export async function enqueueComment(job: CommentJob) {
  // jobId = comment id, so a webhook delivered twice is processed once.
  await commentQueue().add("process", job, {
    jobId: `${job.comment.platform}-${job.comment.externalId}`,
    attempts: 3,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: 1000,
    removeOnFail: 1000,
  });
}

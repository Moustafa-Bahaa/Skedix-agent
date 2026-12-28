import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/**
 * The only way anything reaches the server's log: one JSON object a line, cleaned of secrets
 * and contact details, and carrying the trace of the work it belongs to.
 * Ids, names of things, numbers and reasons go in. What people wrote never does.
 */

/** Follows one piece of work through every layer below it. Filled in as more becomes known. */
export interface Trace {
  id: string;
  /** Where the work came from: webhook, cron, job, or the screen that asked. */
  source: string;
  workspace?: string;
  /** agent_executions.id */
  execution?: string;
  job?: string;
}

const store = new AsyncLocalStorage<Trace>();
export const currentTrace = (): Readonly<Trace> | undefined => store.getStore();

/** Whose work this turned out to be, once that is known. Changes the trace it was called under. */
export function traceWorkspace(id: string) {
  const t = store.getStore();
  if (t) t.workspace = id;
}

/** Runs work under a trace. Inside another one it keeps that one's id and only adds to it. */
export function inTrace<T>(more: Partial<Omit<Trace, "id">> & { source?: string }, work: () => T): T {
  const outer = store.getStore();
  return store.run({ ...(outer ?? { id: randomUUID(), source: "unknown" }), ...more } as Trace, work);
}

const SECRETS: [RegExp, string][] = [
  [/\b(access_token|appsecret_proof|client_secret|fb_exchange_token|refresh_token|api[_-]?key|apikey|password|secret_token|token|code|key)(=|["']\s*[:=]\s*["'])[^\s"'&,;)}]+/gi, "$1$2[hidden]"],
  [/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [hidden]"],
  [/\bbot\d{6,}:[\w-]+/g, "bot[hidden]"],
  [/\b(?:EAA|IGAA|IGQ)[\w-]{12,}/g, "[hidden]"], // Meta
  [/(\baccess token:?\s+["']?)(?=[\w|.-]*\d)[\w|.-]{16,}/gi, "$1[hidden]"], // "Malformed access token ..."
  [/\b[0-9a-f]{32,}\b/gi, "[hidden]"], // an app secret, or a proof made with it
  [/\bAIza[\w-]{20,}/g, "[hidden]"], // Google
  [/\b(?:sk|sb_secret|sb_publishable|ghp|gho)[-_][\w-]{12,}/g, "[hidden]"],
  [/\beyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g, "[hidden]"], // JWT
  [/\bv1\.[\w-]{12,}\.[\w-]{12,}\.[\w-]+/g, "[hidden]"], // lib/crypto.ts
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
  [/(?<![\w.:-])(?!\d{4}-\d\d-\d\d)\+?\d(?:[\s-]?\d){8,13}(?![\w-])/g, "[number]"], // phone numbers
];

export const redact = (t: string, max = 500) => SECRETS.reduce((s, [re, to]) => s.replace(re, to), t.slice(0, max * 2)).slice(0, max);

/** What an error may say anywhere it is kept: a row, a job, an answer. Whoever wrote the message may have put a token in it. */
export const reason = (err: unknown, max = 500) => redact(err instanceof Error ? err.message : String(err), max);

/** What an error may say in the log: its message, its kind, and where in our code it came from. */
function describe(err: unknown) {
  if (!(err instanceof Error)) return err === undefined ? undefined : { message: redact(String(err)) };
  const { code, status, httpStatus } = err as { code?: unknown; status?: unknown; httpStatus?: unknown };
  const at = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l) && !l.includes("node_modules") && !l.includes("node:")).slice(0, 4);
  return {
    name: err.name === "Error" ? err.constructor.name : err.name, message: redact(err.message),
    ...(code !== undefined ? { code } : {}), ...(status ?? httpStatus ? { status: status ?? httpStatus } : {}), ...(at.length ? { at: at.map((l) => l.trim().slice(3)) } : {}),
  };
}

export type Fields = Record<string, string | number | boolean | null | undefined>;
type Level = "info" | "warn" | "error";

function write(level: Level, event: string, fields: Fields, err?: unknown) {
  const m = event.match(/^\[([\w-]+)\]\s*([\s\S]*?):?$/);
  const t = store.getStore();
  const own = {
    level, time: new Date().toISOString(), ...(m ? { area: m[1], event: redact(m[2]) || "failed" } : { event: redact(event) }),
    ...(t ? { trace: t.id, source: t.source, ...(t.workspace && { workspace: t.workspace }), ...(t.execution && { execution: t.execution }), ...(t.job && { job: t.job }) } : {}),
  };
  const said = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? redact(v, 1000) : v]));
  const line = { ...own, ...said, ...own, error: describe(err) }; // the same order in every line, and no field can replace these
  console[level === "info" ? "log" : level](JSON.stringify(line));
}

export const log = {
  info: (event: string, fields: Fields = {}) => write("info", event, fields),
  warn: (event: string, fields: Fields = {}) => write("warn", event, fields),
  /** "[area] what went wrong", and the error itself. */
  error: (event: string, err?: unknown, fields: Fields = {}) => write("error", event, fields, err),
};

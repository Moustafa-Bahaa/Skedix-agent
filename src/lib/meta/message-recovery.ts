import type { ChannelRow, IncomingMessage } from "@/shared/types";
import { channelToken, graph, GraphNetworkError } from "./graph";

/** Read-only foundation for recovery. Not wired to a route, job or event intake yet. */
export const RECOVERY_THREADS_PER_PAGE = 10;
export const RECOVERY_MESSAGES_PER_THREAD = 20;
const DAY_MS = 86_400_000;
const FIELDS = "id,messages.limit(20){id,message,created_time,from,to,is_unsupported}";

type RecoveryChannel = Pick<ChannelRow, "platform" | "external_id" | "page_id" | "access_token" | "name" | "status">;
export interface RecoveryWindow {
  since: string;
  until: string;
  after?: string | null;
}
export interface RecoveryPage {
  /** This is a page of visible text messages, never a claim of complete inbox coverage. */
  scope: "visible_page_only";
  messages: IncomingMessage[];
  nextAfter: string | null;
  /** The outer edge says more data exists but no safe continuation was supplied. */
  outerGap: boolean;
  threadsRead: number;
  /** Missing, truncated or paginated nested message edges. */
  threadGaps: number;
  invalidMessages: number;
  unsupportedMessages: number;
  duplicateMessages: number;
}

const object = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const safeString = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= max && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;
const id = (v: unknown) => safeString(v, 1000);
const cursor = (v: unknown) => safeString(v, 4096);
function time(v: unknown): number {
  if (typeof v !== "string") return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.exec(v);
  if (!m) return NaN;
  const [year, month, day] = m.slice(1, 4).map(Number);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return NaN;
  return Date.parse(v);
}

function bounds(ch: RecoveryChannel, w: RecoveryWindow) {
  const since = time(w.since);
  const until = time(w.until);
  if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until || until - since > DAY_MS || until > Date.now()) {
    throw new Error("invalid recovery window");
  }
  if (ch.status !== "active" || !id(ch.external_id) || !id(ch.page_id) ||
      (ch.platform !== "instagram" && ch.platform !== "facebook") ||
      (ch.platform === "facebook" && ch.page_id !== ch.external_id)) throw new Error("invalid recovery channel");
  if (w.after != null && !cursor(w.after)) throw new Error("invalid recovery cursor");
  return { since, until };
}

/** Only the business account itself is an own party. On Instagram the linked Page ID is not a substitute. */
function readMessage(ch: RecoveryChannel, raw: unknown, since: number, until: number): IncomingMessage | "outside" | "invalid" | "unsupported" {
  const m = object(raw);
  const at = time(m.created_time);
  if (!Number.isFinite(at) || at > Date.now() + DAY_MS) return "invalid";
  if (at < since || at > until) return "outside";
  const mid = id(m.id);
  const from = id(object(m.from).id);
  const recipients = object(m.to).data;
  const to = Array.isArray(recipients) && recipients.length === 1 ? id(object(recipients[0]).id) : null;
  const fromOwn = from === ch.external_id;
  const toOwn = to === ch.external_id;
  if (!mid || !from || !to || fromOwn === toOwn ||
      (ch.platform === "instagram" && ch.page_id !== ch.external_id && (from === ch.page_id || to === ch.page_id))) return "invalid";
  if (m.is_unsupported !== undefined && typeof m.is_unsupported !== "boolean") return "invalid";
  if (m.is_unsupported === true || typeof m.message !== "string" || !m.message.trim()) return "unsupported";
  if (m.message.length > 20_000) return "invalid";
  return { type: "message", platform: ch.platform, accountId: ch.external_id,
    contactId: fromOwn ? to : from, messageId: mid, text: m.message, fromPage: fromOwn,
    createdAt: new Date(at).toISOString(), raw: null };
}

/** Pure normalization. Never trusts a paging URL, a guessed party or an absent nested edge. */
export function parseRecoveryPage(ch: RecoveryChannel, w: RecoveryWindow, payload: unknown): RecoveryPage {
  const { since, until } = bounds(ch, w);
  const page = object(payload);
  if (!Array.isArray(page.data) || page.data.length > RECOVERY_THREADS_PER_PAGE) throw new GraphNetworkError("invalid recovery page");
  const p = object(page.paging);
  const malformedPaging = page.paging != null && (typeof page.paging !== "object" || Array.isArray(page.paging));
  const hasNext = p.next != null;
  const next = hasNext && typeof p.next === "string" && p.next.length ? cursor(object(p.cursors).after) : null;
  const nextAfter = next && next !== w.after ? next : null;
  const result: RecoveryPage = { scope: "visible_page_only", messages: [], nextAfter,
    outerGap: malformedPaging || (hasNext && !nextAfter) || (!hasNext && page.data.length === RECOVERY_THREADS_PER_PAGE), threadsRead: page.data.length, threadGaps: 0,
    invalidMessages: 0, unsupportedMessages: 0, duplicateMessages: 0 };
  const known = new Map<string, IncomingMessage>();
  const conflicts = new Set<string>();
  for (const raw of page.data) {
    const thread = object(raw);
    const edge = object(thread.messages);
    if (!id(thread.id) || !Array.isArray(edge.data)) { result.threadGaps++; continue; }
    // At the detail limit there may be older messages even if no next cursor is supplied.
    if (edge.data.length >= RECOVERY_MESSAGES_PER_THREAD || object(edge.paging).next != null ||
        (edge.paging != null && (typeof edge.paging !== "object" || Array.isArray(edge.paging)))) result.threadGaps++;
    for (const rawMessage of edge.data.slice(0, RECOVERY_MESSAGES_PER_THREAD)) {
      const m = readMessage(ch, rawMessage, since, until);
      if (m === "outside") continue;
      if (m === "invalid") { result.invalidMessages++; continue; }
      if (m === "unsupported") { result.unsupportedMessages++; continue; }
      const prev = known.get(m.messageId);
      if (prev || conflicts.has(m.messageId)) {
        result.duplicateMessages++;
        if (prev && (prev.contactId !== m.contactId || prev.fromPage !== m.fromPage || prev.createdAt !== m.createdAt || prev.text !== m.text)) {
          known.delete(m.messageId);
          conflicts.add(m.messageId);
          result.invalidMessages++;
        }
        continue;
      }
      known.set(m.messageId, m);
    }
  }
  result.messages = [...known.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.messageId.localeCompare(b.messageId));
  return result;
}

/** Exactly one bounded Graph read, using only the channel token and a cursor parameter.
 * Caller must enforce authorization, rate budget, deadline and durable checkpointing before wiring it up.
 */
export async function readMessageRecoveryPage(ch: RecoveryChannel, w: RecoveryWindow): Promise<RecoveryPage> {
  bounds(ch, w);
  const payload = await graph<unknown>(`${encodeURIComponent(ch.page_id)}/conversations`, channelToken(ch), { params: {
    platform: ch.platform === "instagram" ? "instagram" : "messenger", limit: String(RECOVERY_THREADS_PER_PAGE),
    fields: FIELDS, ...(w.after ? { after: w.after } : {}),
  } });
  return parseRecoveryPage(ch, w, payload);
}

/** An ephemeral scan, never a durable cursor or a promise of complete inbox history. */
export interface RecoveryScan {
  scope: "visible_scan_only";
  window: Pick<RecoveryWindow, "since" | "until">;
  stop: "end_of_visible_edge" | "page_budget" | "deadline" | "cursor_cycle" | "outer_gap";
  pagesRead: number;
  threadsRead: number;
  threadGaps: number;
  invalidMessages: number;
  unsupportedMessages: number;
  duplicateMessages: number;
  conflictingMessages: number;
  /** Candidates are withheld for any known gap, ambiguity or interrupted scan. */
  candidates: IncomingMessage[];
  eligibleForStaging: boolean;
}

const MAX_SCAN_PAGES = 5;
const MAX_SCAN_MS = 120_000;
// The existing Graph transport has a 20-second timeout. Reserve that time before each request.
const READ_RESERVE_MS = 20_000;
const PAGE_PAUSE_MS = 600;

/** Inactive bounded reader. No writes, dispatch, retries, or durable progress.
 * A future caller must enforce workspace ownership, cross-run quotas and activation gates.
 * Provider failures propagate unchanged; nothing from an interrupted scan is returned for staging.
 */
export async function readMessageRecoveryWindow(
  ch: RecoveryChannel,
  w: RecoveryWindow,
  options: { maxPages?: number; budgetMs?: number } = {},
): Promise<RecoveryScan> {
  bounds(ch, w);
  if (w.after != null) throw new Error("recovery scan must start without a cursor");
  const maxPages = options.maxPages ?? 3;
  const budgetMs = options.budgetMs ?? 75_000;
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_SCAN_PAGES ||
      !Number.isInteger(budgetMs) || budgetMs < READ_RESERVE_MS || budgetMs > MAX_SCAN_MS) {
    throw new Error("invalid recovery scan budget");
  }
  const window = { since: w.since, until: w.until };
  const deadline = Date.now() + budgetMs;
  const scan: RecoveryScan = { scope: "visible_scan_only", window, stop: "page_budget", pagesRead: 0,
    threadsRead: 0, threadGaps: 0, invalidMessages: 0, unsupportedMessages: 0,
    duplicateMessages: 0, conflictingMessages: 0, candidates: [], eligibleForStaging: false };
  const seenCursors = new Set<string>();
  const known = new Map<string, IncomingMessage>();
  const conflicts = new Set<string>();
  let after: string | null = null;
  while (scan.pagesRead < maxPages) {
    if (deadline - Date.now() < READ_RESERVE_MS) { scan.stop = "deadline"; break; }
    if (scan.pagesRead) {
      // Sequential reads, spaced even when the provider returns immediately.
      if (deadline - Date.now() < READ_RESERVE_MS + PAGE_PAUSE_MS) { scan.stop = "deadline"; break; }
      await new Promise<void>((resolve) => setTimeout(resolve, PAGE_PAUSE_MS));
      if (deadline - Date.now() < READ_RESERVE_MS) { scan.stop = "deadline"; break; }
    }
    const page = await readMessageRecoveryPage(ch, { ...window, after });
    scan.pagesRead++;
    scan.threadsRead += page.threadsRead;
    scan.threadGaps += page.threadGaps;
    scan.invalidMessages += page.invalidMessages;
    scan.unsupportedMessages += page.unsupportedMessages;
    scan.duplicateMessages += page.duplicateMessages;
    for (const m of page.messages) {
      const prev = known.get(m.messageId);
      if (prev || conflicts.has(m.messageId)) {
        scan.duplicateMessages++;
        if (prev && (prev.contactId !== m.contactId || prev.fromPage !== m.fromPage ||
            prev.createdAt !== m.createdAt || prev.text !== m.text)) {
          known.delete(m.messageId);
          conflicts.add(m.messageId);
          scan.conflictingMessages++;
        }
      } else known.set(m.messageId, m);
    }
    if (Date.now() > deadline) { scan.stop = "deadline"; break; }
    if (page.outerGap) { scan.stop = "outer_gap"; break; }
    if (!page.nextAfter) { scan.stop = "end_of_visible_edge"; break; }
    if (seenCursors.has(page.nextAfter)) { scan.stop = "cursor_cycle"; break; }
    seenCursors.add(page.nextAfter);
    after = page.nextAfter;
  }
  scan.eligibleForStaging = scan.stop === "end_of_visible_edge" && scan.threadGaps === 0 &&
    scan.invalidMessages === 0 && scan.unsupportedMessages === 0 && scan.conflictingMessages === 0;
  if (scan.eligibleForStaging) {
    scan.candidates = [...known.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.messageId.localeCompare(b.messageId));
  }
  return scan;
}

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

let sb: SupabaseClient | null = null;

/** Server-only client with the service role. Never import this into a client component. */
export function db(): SupabaseClient {
  if (!sb) {
    const e = env();
    sb = createClient(e.SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return sb;
}

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(`[db] ${res.error.message}`);
  return res.data;
}

/** Text from outside without what Postgres can't store: NUL, and halves of a cut-off emoji. */
const storable = (t: string) => t.replace(/\u0000/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");

export type Platform = "facebook" | "instagram";

// ---------- Workspaces ----------

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  brand: Record<string, unknown>;
  auto_reply_enabled: boolean;
  telegram_chat_id: string | null;
  telegram_link_code: string | null;
  created_at: string;
}

export type Role = "owner" | "admin" | "member";

export async function getWorkspace(id: string): Promise<WorkspaceRow | null> {
  return check(await db().from("workspaces").select("*").eq("id", id).maybeSingle()) as WorkspaceRow | null;
}

export async function listAllWorkspaces(): Promise<WorkspaceRow[]> {
  return check(await db().from("workspaces").select("*").order("created_at")) as WorkspaceRow[];
}

export async function listMyWorkspaces(userId: string): Promise<(WorkspaceRow & { role: Role })[]> {
  const rows = check(
    await db().from("workspace_members").select("role, workspaces(*)").eq("user_id", userId).order("created_at"),
  ) as unknown as { role: Role; workspaces: WorkspaceRow }[];
  return rows.filter((r) => r.workspaces).map((r) => ({ ...r.workspaces, role: r.role }));
}

export async function memberRole(workspaceId: string, userId: string): Promise<Role | null> {
  const row = check(
    await db()
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle(),
  ) as { role: Role } | null;
  return row?.role ?? null;
}

export async function createWorkspace(w: { name: string; slug: string; brand: object; ownerId: string }) {
  const ws = check(
    await db().from("workspaces").insert({ name: w.name, slug: w.slug, brand: w.brand }).select("*").single(),
  ) as WorkspaceRow;
  check(await db().from("workspace_members").insert({ workspace_id: ws.id, user_id: w.ownerId, role: "owner" }));
  return ws;
}

export async function slugTaken(slug: string): Promise<boolean> {
  const row = check(await db().from("workspaces").select("id").eq("slug", slug).maybeSingle());
  return Boolean(row);
}

export async function updateWorkspace(
  id: string,
  patch: Partial<Pick<WorkspaceRow, "name" | "brand" | "auto_reply_enabled" | "telegram_chat_id" | "telegram_link_code">>,
) {
  check(await db().from("workspaces").update(patch).eq("id", id));
}

export async function findWorkspaceByLinkCode(code: string): Promise<WorkspaceRow | null> {
  return check(
    await db().from("workspaces").select("*").eq("telegram_link_code", code).maybeSingle(),
  ) as WorkspaceRow | null;
}

// ---------- Channels ----------

export interface ChannelRow {
  id: string;
  workspace_id: string;
  platform: Platform;
  external_id: string;
  page_id: string;
  name: string;
  username: string | null;
  access_token: string | null;
  status: "active" | "disconnected" | "error";
  error: string | null;
  /** How far new comments have been read by the sync (see sync.ts). Null until the first run. */
  synced_at?: string | null;
  /** Older stretches of comments the sync still has to read (see sync.ts). */
  sync_gaps?: SyncGap[];
  /** Goes up with every saved sync, so overlapping runs can't overwrite each other's progress. */
  sync_rev?: number;
  created_at: string;
}

/** Comments on one post, newer than `since`, that have not been read from page `after` (null: the newest) down. */
export interface SyncGap {
  post: string;
  after: string | null;
  since: string;
  /** Only this one page: something on it could not be stored. */
  one?: true;
}

/** Saves how far a channel was read. False, and nothing changes, when another run saved first. */
export async function saveSync(ch: ChannelRow, p: { synced_at: string; sync_gaps: SyncGap[] }): Promise<boolean> {
  const rev = ch.sync_rev ?? 0;
  const rows = check(
    await db().from("channels").update({ ...p, sync_rev: rev + 1 }).eq("id", ch.id).eq("sync_rev", rev).select("id"),
  ) as { id: string }[];
  if (!rows.length) return false;
  Object.assign(ch, p, { sync_rev: rev + 1 });
  return true;
}

export async function listChannels(workspaceId: string): Promise<ChannelRow[]> {
  return check(
    await db().from("channels").select("*").eq("workspace_id", workspaceId).order("created_at"),
  ) as ChannelRow[];
}

export async function getChannel(id: string): Promise<ChannelRow> {
  return check(await db().from("channels").select("*").eq("id", id).single()) as ChannelRow;
}

export async function findChannel(platform: Platform, externalId: string): Promise<ChannelRow | null> {
  return check(
    await db()
      .from("channels")
      .select("*")
      .eq("platform", platform)
      .eq("external_id", externalId)
      .eq("status", "active")
      .maybeSingle(),
  ) as ChannelRow | null;
}

/** Adds a channel, or reconnects it. A channel already in another workspace is refused. */
export async function upsertChannel(c: Omit<ChannelRow, "id" | "created_at" | "status" | "error">) {
  const existing = check(
    await db().from("channels").select("*").eq("platform", c.platform).eq("external_id", c.external_id).maybeSingle(),
  ) as ChannelRow | null;
  if (existing && existing.workspace_id !== c.workspace_id && existing.status === "active") {
    throw new Error(`${c.name} is already connected to another workspace`);
  }
  if (existing) {
    check(
      await db()
        .from("channels")
        .update({ ...c, status: "active", error: null })
        .eq("id", existing.id),
    );
    return existing.id;
  }
  const row = check(await db().from("channels").insert(c).select("id").single()) as { id: string };
  return row.id;
}

export async function updateChannel(
  id: string,
  patch: Partial<Pick<ChannelRow, "status" | "error" | "access_token" | "synced_at">>,
) {
  check(await db().from("channels").update(patch).eq("id", id));
}

// ---------- Conversations ----------

export type ConversationStatus =
  | "new"
  | "pending_approval"
  | "needs_owner"
  | "replied"
  | "auto_replied"
  | "done"
  | "ignored"
  | "error";

export interface ConversationRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  platform: Platform;
  kind: "comment" | "message";
  thread_key: string;
  contact_id: string | null;
  contact_name: string | null;
  post_id: string | null;
  post_text: string | null;
  status: ConversationStatus;
  category: string | null;
  classification: Record<string, unknown> | null;
  decision_reason: string | null;
  error: string | null;
  last_message_at: string;
  last_inbound_at: string | null;
  last_message_text: string | null;
  created_at: string;
}

/** Finds the conversation for a thread, creating it the first time. */
export async function getOrCreateConversation(c: {
  workspace_id: string;
  channel_id: string;
  platform: Platform;
  kind: "comment" | "message";
  thread_key: string;
  contact_id: string | null;
  contact_name: string | null;
  post_id: string | null;
}): Promise<ConversationRow> {
  const found = check(
    await db()
      .from("conversations")
      .select("*")
      .eq("channel_id", c.channel_id)
      .eq("kind", c.kind)
      .eq("thread_key", c.thread_key)
      .maybeSingle(),
  ) as ConversationRow | null;
  if (found) return found;
  const res = await db()
    .from("conversations")
    .upsert({ ...c, contact_name: c.contact_name && storable(c.contact_name) }, { onConflict: "channel_id,kind,thread_key", ignoreDuplicates: true })
    .select("*");
  const rows = check(res) as ConversationRow[];
  if (rows.length) return rows[0];
  // Created by a parallel delivery between the read and the insert.
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("channel_id", c.channel_id)
      .eq("kind", c.kind)
      .eq("thread_key", c.thread_key)
      .single(),
  ) as ConversationRow;
}

export async function getConversation(id: string): Promise<ConversationRow> {
  return check(await db().from("conversations").select("*").eq("id", id).single()) as ConversationRow;
}

export async function updateConversation(
  id: string,
  patch: Partial<
    Pick<
      ConversationRow,
      | "status"
      | "category"
      | "classification"
      | "decision_reason"
      | "error"
      | "post_text"
      | "contact_name"
      | "last_message_at"
      | "last_inbound_at"
      | "last_message_text"
    >
  >,
) {
  check(await db().from("conversations").update(patch).eq("id", id));
}

/** Comment threads on a channel still waiting for an answer, newest first. */
export async function listOpenComments(channelId: string, sinceIso: string, limit = 50): Promise<ConversationRow[]> {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("channel_id", channelId)
      .eq("kind", "comment")
      .in("status", ["new", "pending_approval", "needs_owner", "error"])
      .gte("last_inbound_at", sinceIso)
      .order("last_inbound_at", { ascending: false })
      .limit(limit),
  ) as ConversationRow[];
}

/** Which of these platform message ids are already stored in the workspace. */
export async function knownMessageIds(workspaceId: string, ids: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const rows = check(
      await db().from("messages").select("external_id").eq("workspace_id", workspaceId).in("external_id", ids.slice(i, i + 200)),
    ) as { external_id: string }[];
    rows.forEach((r) => known.add(r.external_id));
  }
  return known;
}

/** After this many runs were cut off in a row, a message goes to the owner instead of another try. */
const MAX_INTERRUPTED = 3;

/**
 * Conversations still "new" with no decision since before `beforeIso` go to `to` (the queue):
 * the run that was handling them was cut off. One being handled right now is left alone.
 */
export async function requeueUndecided(channelId: string, to: string, beforeIso: string): Promise<number> {
  const found = check(
    await db()
      .from("conversations")
      .select("id")
      .eq("channel_id", channelId)
      .eq("status", "new")
      .is("decision_reason", null)
      .lt("last_inbound_at", beforeIso)
      .order("last_inbound_at", { ascending: false })
      .limit(100),
  ) as { id: string }[];
  if (!found.length) return 0;
  const leases = check(
    await db()
      .from("messages")
      .select("conversation_id, processing_until, processing_attempts")
      .in("conversation_id", found.map((c) => c.id))
      .gt("processing_attempts", 0),
  ) as { conversation_id: string; processing_until: string | null; processing_attempts: number }[];
  const busy = new Set(leases.filter((l) => l.processing_until && Date.parse(l.processing_until) > Date.now()).map((l) => l.conversation_id));
  const worn = new Set(leases.filter((l) => l.processing_attempts >= MAX_INTERRUPTED).map((l) => l.conversation_id));
  const move = async (ids: string[], patch: object) => {
    if (!ids.length) return 0;
    const rows = check(
      await db().from("conversations").update(patch).in("id", ids).eq("status", "new").is("decision_reason", null).select("id"),
    ) as { id: string }[];
    return rows.length;
  };
  const free = found.map((c) => c.id).filter((id) => !busy.has(id));
  await move(free.filter((id) => worn.has(id)), { status: "needs_owner", decision_reason: INTERRUPTED });
  return move(free.filter((id) => !worn.has(id)), { decision_reason: to });
}

/** decision_reason of a message whose processing was cut off again and again. */
export const INTERRUPTED = "processing was interrupted several times";

/** When a stored message was written, by the platform's clock. */
export async function messageTime(id: string): Promise<string | null> {
  const row = check(await db().from("messages").select("created_at").eq("id", id).maybeSingle()) as { created_at: string } | null;
  return row?.created_at ?? null;
}

/** Atomically moves a conversation from one status to another. False if it is no longer in `from`. */
export async function claimStatus(id: string, from: ConversationStatus, patch: Partial<Pick<ConversationRow, "status" | "decision_reason">>): Promise<boolean> {
  const rows = check(await db().from("conversations").update(patch).eq("id", id).eq("status", from).select("id")) as { id: string }[];
  return rows.length === 1;
}

/** Updates a conversation unless the person wrote again after `since`. */
export async function settleConversation(
  id: string,
  since: string,
  patch: Partial<Pick<ConversationRow, "status" | "error" | "decision_reason" | "last_message_at" | "last_message_text">>,
) {
  check(await db().from("conversations").update(patch).eq("id", id).or(`last_inbound_at.is.null,last_inbound_at.lte.${since}`));
}

/** Conversations whose decision_reason starts with `prefix` (claims in progress). */
export async function listClaimed(channelId: string, prefix: string): Promise<ConversationRow[]> {
  return check(
    await db().from("conversations").select("*").eq("channel_id", channelId).eq("status", "new").like("decision_reason", `${prefix}%`).limit(100),
  ) as ConversationRow[];
}

/** Atomically moves one conversation's decision_reason from `from` to `to`. False if someone else got it first. */
export async function claimConversation(id: string, from: string, to: string): Promise<boolean> {
  const rows = check(
    await db().from("conversations").update({ decision_reason: to }).eq("id", id).eq("decision_reason", from).select("id"),
  ) as { id: string }[];
  return rows.length === 1;
}

/** Moves conversations waiting with `from` since before `beforeIso` to `to`. Returns how many. */
export async function releaseWaitingConversations(channelId: string, from: string, to: string, beforeIso: string): Promise<number> {
  const rows = check(
    await db()
      .from("conversations")
      .update({ decision_reason: to })
      .eq("channel_id", channelId)
      .eq("status", "new")
      .eq("decision_reason", from)
      .lt("last_inbound_at", beforeIso)
      .select("id"),
  ) as { id: string }[];
  return rows.length;
}

/** Queued conversations of one kind (old comments, interrupted messages), newest first. */
export async function listBacklog(channelId: string, limit = 40, kind: "comment" | "message" = "comment"): Promise<ConversationRow[]> {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("channel_id", channelId)
      .eq("kind", kind)
      .eq("status", "new")
      .eq("decision_reason", "backlog")
      .order("last_inbound_at", { ascending: false })
      .limit(limit),
  ) as ConversationRow[];
}

export async function countBacklog(workspaceId: string): Promise<number> {
  const res = await db()
    .from("conversations")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("status", "new")
    .eq("decision_reason", "backlog");
  if (res.error) throw new Error(`[db] ${res.error.message}`);
  return res.count ?? 0;
}

/** Comments closed by the skip rules (no words, other automation) since a time. */
export async function listAutoClosedComments(workspaceId: string, sinceIso: string, limit = 200): Promise<ConversationRow[]> {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("kind", "comment")
      .eq("status", "done")
      .in("decision_reason", ["auto: no words to answer", "auto: handled by another automation"])
      .gte("last_inbound_at", sinceIso)
      .order("last_inbound_at", { ascending: false })
      .limit(limit),
  ) as ConversationRow[];
}

export const WAITING: ConversationStatus[] = ["pending_approval", "needs_owner", "error"];

/** A message, or a comment nobody decided on, still "new" after this long was cut off: it needs attention. */
export const STUCK_MS = 10 * 60_000;

export function isStuck(c: Pick<ConversationRow, "status" | "kind" | "decision_reason" | "last_inbound_at">, now = Date.now()): boolean {
  return c.status === "new" && (c.kind === "message" || !c.decision_reason) && Boolean(c.last_inbound_at) && now - Date.parse(c.last_inbound_at!) > STUCK_MS;
}

/** The same rule as isStuck, as database filters: waiting for the owner includes stuck; "auto" leaves it out. */
function stuckFilters() {
  const t = new Date(Date.now() - STUCK_MS).toISOString();
  return {
    waiting: `status.in.(${WAITING.join(",")}),and(status.eq.new,kind.eq.message,last_inbound_at.lt.${t}),and(status.eq.new,decision_reason.is.null,last_inbound_at.lt.${t})`,
    notStuck: `last_inbound_at.is.null,last_inbound_at.gte.${t},and(kind.eq.comment,decision_reason.not.is.null)`,
  };
}

/** The inbox's top-level split, by who has the conversation now. */
export const BUCKETS = {
  wait: WAITING, // waiting for the owner
  auto: ["new"] as ConversationStatus[], // Skedix or a Meta automation is on it
  answered: ["replied", "auto_replied"] as ConversationStatus[],
  closed: ["done", "ignored"] as ConversationStatus[],
};
export type Bucket = keyof typeof BUCKETS | "all";

export interface InboxFilter {
  platform?: Platform;
  kind?: "comment" | "message";
  bucket?: Bucket;
  search?: string;
  limit?: number;
}

export async function listConversations(workspaceId: string, f: InboxFilter = {}): Promise<ConversationRow[]> {
  let q = db()
    .from("conversations")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("last_message_at", { ascending: false })
    .limit(f.limit ?? 80);
  if (f.platform) q = q.eq("platform", f.platform);
  if (f.kind) q = q.eq("kind", f.kind);
  if (f.bucket === "wait") q = q.or(stuckFilters().waiting);
  else if (f.bucket && f.bucket !== "all") q = q.in("status", BUCKETS[f.bucket]);
  if (f.bucket === "auto") q = q.or(stuckFilters().notStuck);
  if (f.search) {
    const s = f.search.replace(/[%,()]/g, " ").trim();
    if (s) q = q.or(`contact_name.ilike.%${s}%,last_message_text.ilike.%${s}%`);
  }
  return check(await q) as ConversationRow[];
}

/** How many conversations sit in each bucket, for the inbox tabs. */
export async function countBuckets(workspaceId: string, f: Pick<InboxFilter, "platform" | "kind"> = {}) {
  const count = async (statuses: ConversationStatus[] | null, or?: string) => {
    let q = db().from("conversations").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId);
    if (f.platform) q = q.eq("platform", f.platform);
    if (f.kind) q = q.eq("kind", f.kind);
    if (statuses) q = q.in("status", statuses);
    if (or) q = q.or(or);
    const res = await q;
    if (res.error) throw new Error(`[db] ${res.error.message}`);
    return res.count ?? 0;
  };
  const [wait, auto, answered, closed, all] = await Promise.all([
    count(null, stuckFilters().waiting),
    count(BUCKETS.auto, stuckFilters().notStuck),
    count(BUCKETS.answered),
    count(BUCKETS.closed),
    count(null),
  ]);
  return { wait, auto, answered, closed, all };
}

export async function countWaiting(workspaceId: string) {
  const rows = check(
    await db().from("conversations").select("platform").eq("workspace_id", workspaceId).or(stuckFilters().waiting),
  ) as { platform: Platform }[];
  return {
    all: rows.length,
    facebook: rows.filter((r) => r.platform === "facebook").length,
    instagram: rows.filter((r) => r.platform === "instagram").length,
  };
}

export interface Overview {
  /** New conversations per day, oldest first (7 days, Cairo days). */
  days: { day: string; count: number }[];
  today: number;
  week: number;
  /** Closed with no work from the owner: auto replies, automation keywords, empty comments. */
  handledForYou: number;
  /** Answered by the owner (from Skedix or the Meta apps). */
  youAnswered: number;
  waiting: number;
  byCategory: { key: string; count: number }[];
}

const CAIRO = "Africa/Cairo";
const dayKey = (iso: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO }).format(new Date(iso));

/** Numbers for the inbox overview: what came in this week and who handled it. */
export async function inboxOverview(workspaceId: string, now = new Date()): Promise<Overview> {
  const since = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const rows = check(
    await db()
      .from("conversations")
      .select("status,kind,category,decision_reason,last_inbound_at,created_at")
      .eq("workspace_id", workspaceId)
      .gte("created_at", since)
      .limit(5000),
  ) as Pick<ConversationRow, "status" | "kind" | "category" | "decision_reason" | "last_inbound_at" | "created_at">[];

  const days: { day: string; count: number }[] = [];
  for (let i = 6; i >= 0; i--) days.push({ day: dayKey(new Date(now.getTime() - i * 86400_000)), count: 0 });
  const index = new Map(days.map((d, i) => [d.day, i]));
  const cats: Record<string, number> = {};
  let handledForYou = 0;
  let youAnswered = 0;
  let waiting = 0;
  for (const r of rows) {
    const i = index.get(dayKey(r.created_at));
    if (i !== undefined) days[i].count++;
    if (r.category) cats[r.category] = (cats[r.category] ?? 0) + 1;
    const auto = r.decision_reason?.startsWith("auto:");
    if (r.status === "auto_replied" || r.status === "ignored" || (r.status === "done" && auto)) handledForYou++;
    else if (r.status === "replied" || r.status === "done") youAnswered++;
    else if (WAITING.includes(r.status) || isStuck(r, now.getTime())) waiting++;
  }
  return {
    days,
    today: days.at(-1)?.count ?? 0,
    week: rows.length,
    handledForYou,
    youAnswered,
    waiting,
    byCategory: Object.entries(cats)
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count),
  };
}

export async function listErroredConversationsSince(workspaceId: string, sinceIso: string, limit = 20) {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("status", "error")
      .gte("last_message_at", sinceIso)
      .order("last_message_at")
      .limit(limit),
  ) as ConversationRow[];
}

// ---------- Messages ----------

export interface MessageRow {
  id: string;
  conversation_id: string;
  workspace_id: string;
  direction: "in" | "out";
  sent_by: "contact" | "owner" | "agent";
  external_id: string | null;
  text: string;
  author_name: string | null;
  /** While the agent works on it (see claimMessage). Past and not cleared: the run was cut off. */
  processing_until?: string | null;
  processing_attempts?: number;
  created_at: string;
}

/**
 * Stores an inbound message and marks its conversation as new, in one transaction
 * (SQL function in migration 0005). Returns null when it was stored before.
 */
export async function recordInbound(
  conversationId: string,
  m: { external_id: string; text: string; author_name: string | null; created_at: string },
  reason: string | null = null,
): Promise<MessageRow | null> {
  const rows = check(
    await db().rpc("record_inbound_message", {
      p_conversation: conversationId,
      p_external_id: m.external_id,
      p_text: storable(m.text),
      p_author: m.author_name && storable(m.author_name),
      p_created_at: m.created_at,
      p_reason: reason,
    }),
  ) as MessageRow[];
  return rows[0] ?? null;
}

/**
 * Takes the lease on an inbound message. False while another run holds it, or when the
 * row changed since `m` was read. (No or() here: PostgREST applies it again to the updated
 * row and answers "nothing changed" when it did.)
 */
export async function claimMessage(m: MessageRow, leaseMs: number): Promise<boolean> {
  const now = new Date();
  const attempts = m.processing_attempts ?? 0;
  let q = db()
    .from("messages")
    .update({ processing_until: new Date(now.getTime() + leaseMs).toISOString(), processing_attempts: attempts + 1 })
    .eq("id", m.id)
    .eq("processing_attempts", attempts);
  q = m.processing_until ? q.lt("processing_until", now.toISOString()) : q.is("processing_until", null);
  return (check(await q.select("id")) as { id: string }[]).length === 1;
}

/** Ends the lease after a run finished, whatever it decided. */
export async function releaseMessage(id: string) {
  check(await db().from("messages").update({ processing_until: null, processing_attempts: 0 }).eq("id", id));
}

/** Stores a message once. Returns null when Meta delivered it before (webhook retry). */
export async function insertMessage(
  m: Omit<MessageRow, "id" | "created_at"> & { created_at?: string },
): Promise<MessageRow | null> {
  if (m.external_id) {
    const dup = check(
      await db()
        .from("messages")
        .select("id")
        .eq("conversation_id", m.conversation_id)
        .eq("external_id", m.external_id)
        .maybeSingle(),
    );
    if (dup) return null;
  }
  const res = await db().from("messages").insert({ ...m, text: storable(m.text) }).select("*").single();
  if (res.error?.code === "23505") return null; // unique index: a parallel retry won
  return check(res) as MessageRow;
}

export async function listMessages(conversationId: string): Promise<MessageRow[]> {
  return check(
    await db().from("messages").select("*").eq("conversation_id", conversationId).order("created_at").limit(200),
  ) as MessageRow[];
}

export async function lastInboundMessage(conversationId: string): Promise<MessageRow | null> {
  return check(
    await db()
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .eq("direction", "in")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ) as MessageRow | null;
}

// ---------- Drafts ----------

export interface DraftRow {
  id: string;
  conversation_id: string;
  message_id: string | null;
  text: string;
  final_text: string | null;
  model: string | null;
  confidence: number | null;
  status: "pending" | "sent" | "rejected" | "failed";
  sent_external_id: string | null;
  error: string | null;
  created_at: string;
  decided_at: string | null;
}

export async function insertDraft(d: {
  conversation_id: string;
  message_id: string | null;
  text: string;
  model: string;
  confidence: number;
}): Promise<DraftRow> {
  // A newer draft replaces any pending one for the same conversation.
  check(
    await db()
      .from("drafts")
      .update({ status: "rejected", decided_at: new Date().toISOString() })
      .eq("conversation_id", d.conversation_id)
      .eq("status", "pending"),
  );
  return check(await db().from("drafts").insert(d).select("*").single()) as DraftRow;
}

export async function getDraft(id: string): Promise<DraftRow> {
  return check(await db().from("drafts").select("*").eq("id", id).single()) as DraftRow;
}

export async function pendingDraft(conversationId: string): Promise<DraftRow | null> {
  return check(
    await db()
      .from("drafts")
      .select("*")
      .eq("conversation_id", conversationId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ) as DraftRow | null;
}

export async function updateDraft(
  id: string,
  patch: Partial<Pick<DraftRow, "status" | "final_text" | "error" | "sent_external_id" | "decided_at">>,
) {
  check(await db().from("drafts").update(patch).eq("id", id));
}

/** Recent replies the owner edited before sending: the agent learns the owner's style from them. */
export async function listEditedReplies(workspaceId: string, limit = 8) {
  const rows = check(
    await db()
      .from("drafts")
      .select("text, final_text, conversations!inner(workspace_id)")
      .eq("conversations.workspace_id", workspaceId)
      .eq("status", "sent")
      .not("final_text", "is", null)
      .order("decided_at", { ascending: false })
      .limit(40),
  ) as unknown as { text: string; final_text: string }[];
  return rows.filter((r) => r.final_text.trim() !== r.text.trim()).slice(0, limit);
}

// ---------- Outbound actions (see outbound.ts) ----------

export type ActionKind = "auto_reply" | "quick_reply" | "owner_reply";
export type ActionStatus = "sending" | "sent" | "failed" | "unknown";

export interface ActionRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  conversation_id: string;
  message_id: string | null;
  draft_id: string | null;
  kind: ActionKind;
  idempotency_key: string;
  text: string;
  target_id: string;
  status: ActionStatus;
  attempts: number;
  actor_user_id: string | null;
  resolved_by: string | null;
  external_id: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  finalized_at: string | null;
  created_at: string;
}

type NewAction = Pick<
  ActionRow,
  "workspace_id" | "channel_id" | "conversation_id" | "message_id" | "draft_id" | "kind" | "idempotency_key" | "text" | "target_id" | "actor_user_id"
>;

/**
 * Claims the right to send one reply. The unique indexes let exactly one caller through:
 * null means the intent was claimed before (and did not certainly fail), or another reply
 * in the conversation is unsettled.
 */
export async function claimAction(a: NewAction): Promise<ActionRow | null> {
  const started_at = new Date().toISOString();
  const res = await db().from("outbound_actions").insert({ ...a, status: "sending", started_at }).select("*").single();
  if (!res.error) return res.data as ActionRow;
  if (res.error.code !== "23505") throw new Error(`[db] ${res.error.message}`);
  // Known intent: it may be claimed again only from "failed".
  const before = await findAction(a.idempotency_key);
  if (before?.status !== "failed") return null;
  const again = await db()
    .from("outbound_actions")
    .update({
      status: "sending", attempts: before.attempts + 1, text: a.text, draft_id: a.draft_id, kind: a.kind, actor_user_id: a.actor_user_id,
      resolved_by: null, error: null, started_at, finished_at: null,
    })
    .eq("id", before.id)
    .eq("status", "failed")
    .select("*");
  if (again.error?.code === "23505") return null;
  return (check(again) as ActionRow[])[0] ?? null;
}

/** Moves an action on, only if it is still in `from`. Null when someone else moved it first. */
export async function moveAction(
  id: string,
  from: ActionStatus,
  patch: Partial<Pick<ActionRow, "status" | "external_id" | "error" | "finished_at" | "finalized_at" | "resolved_by">>,
): Promise<ActionRow | null> {
  return (check(await db().from("outbound_actions").update(patch).eq("id", id).eq("status", from).select("*")) as ActionRow[])[0] ?? null;
}

export async function findAction(key: string): Promise<ActionRow | null> {
  return check(await db().from("outbound_actions").select("*").eq("idempotency_key", key).maybeSingle()) as ActionRow | null;
}

/** The reply in this conversation that is on its way or unsettled. There is at most one. */
export async function openAction(conversationId: string): Promise<ActionRow | null> {
  return check(
    await db().from("outbound_actions").select("*").eq("conversation_id", conversationId).in("status", ["sending", "unknown"]).maybeSingle(),
  ) as ActionRow | null;
}

/** Whether a person's reply went out in this conversation since a moment. */
export async function ownerRepliedSince(conversationId: string, sinceIso: string): Promise<boolean> {
  const rows = check(
    await db()
      .from("outbound_actions")
      .select("id")
      .eq("conversation_id", conversationId)
      .eq("kind", "owner_reply")
      .eq("status", "sent")
      .gte("finished_at", sinceIso)
      .limit(1),
  ) as { id: string }[];
  return rows.length > 0;
}

export async function listActions(
  channelId: string,
  status: ActionStatus,
  f: { startedBefore?: string; finishedAfter?: string; notFinalized?: boolean } = {},
): Promise<ActionRow[]> {
  let q = db().from("outbound_actions").select("*").eq("channel_id", channelId).eq("status", status).order("started_at").limit(20);
  if (f.startedBefore) q = q.lt("started_at", f.startedBefore);
  if (f.finishedAfter) q = q.gte("finished_at", f.finishedAfter);
  if (f.notFinalized) q = q.is("finalized_at", null);
  return check(await q) as ActionRow[];
}

/** Which of these platform reply ids already belong to a reply of ours. */
export async function usedExternalIds(ids: string[]): Promise<Set<string>> {
  const rows = check(await db().from("outbound_actions").select("external_id").in("external_id", ids)) as { external_id: string }[];
  return new Set(rows.map((r) => r.external_id));
}

// ---------- Log, stats, reports, captions ----------

/** With `id`, the row is written once however often this is called. */
export async function logAction(ws: WorkspaceRow, kind: string, refId: string | null, detail: object, id?: string) {
  const res = await db()
    .from("action_log")
    .insert({ ...(id ? { id } : {}), brand_id: ws.slug, workspace_id: ws.id, kind, ref_id: refId, detail });
  if (id && res.error?.code === "23505") return;
  check(res);
}

export async function countAutoRepliesSince(workspaceId: string, sinceIso: string, kind = "auto_reply"): Promise<number> {
  const res = await db()
    .from("action_log")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .eq("kind", kind)
    .gte("created_at", sinceIso);
  if (res.error) throw new Error(`[db] ${res.error.message}`);
  return res.count ?? 0;
}

export async function conversationStatsSince(workspaceId: string, sinceIso: string) {
  const rows = check(
    await db()
      .from("conversations")
      .select("category,status,kind")
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceIso),
  ) as { category: string | null; status: ConversationStatus; kind: string }[];
  const byCategory: Record<string, number> = {};
  let autoReplied = 0;
  let approved = 0;
  let pending = 0;
  let messages = 0;
  for (const r of rows) {
    const k = r.category ?? "unclassified";
    byCategory[k] = (byCategory[k] ?? 0) + 1;
    if (r.status === "auto_replied") autoReplied++;
    if (r.status === "replied") approved++;
    if (r.status === "pending_approval" || r.status === "needs_owner") pending++;
    if (r.kind === "message") messages++;
  }
  return { total: rows.length, comments: rows.length - messages, messages, byCategory, autoReplied, approved, pending };
}

export async function saveCaptionDraft(ws: WorkspaceRow, request: object, result: object, model: string) {
  return check(
    await db()
      .from("caption_drafts")
      .insert({ brand_id: ws.slug, workspace_id: ws.id, request, result, model })
      .select("id")
      .single(),
  ) as { id: string };
}

export async function saveWeeklyPlan(ws: WorkspaceRow, plan: object, model: string) {
  return check(
    await db().from("weekly_plans").insert({ brand_id: ws.slug, workspace_id: ws.id, plan, model }).select("id").single(),
  ) as { id: string };
}

export async function saveReport(
  ws: WorkspaceRow,
  r: { period_start: string; period_end: string; data: object; report: object; model: string },
) {
  return check(
    await db()
      .from("reports")
      .insert({ ...r, brand_id: ws.slug, workspace_id: ws.id })
      .select("id")
      .single(),
  ) as { id: string };
}

export interface ReportRow {
  id: string;
  period_start: string;
  period_end: string;
  report: {
    headline: string;
    bestPost: { id: string; why: string } | null;
    worstPost: { id: string; why: string } | null;
    patterns: string[];
    nextWeek: string[];
  };
  data: { commentStats: Record<string, unknown>; postCount: number };
  created_at: string;
}

export async function listReports(workspaceId: string, limit = 12): Promise<ReportRow[]> {
  return check(
    await db()
      .from("reports")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as ReportRow[];
}

/** Copies a phase 1 brand's comments into a workspace (SQL function in migration 0002). */
export async function importPhase1(workspaceId: string, brandId: string): Promise<number> {
  return check(
    await db().rpc("import_phase1_comments", { p_workspace: workspaceId, p_brand: brandId }),
  ) as number;
}

// ---------- Waitlist ----------

/** Adds someone to the waitlist. Returns false when the email is already on it. */
export async function joinWaitlist(w: { email: string; page: string | null; business: string | null }): Promise<boolean> {
  const res = await db().from("waitlist").insert(w);
  if (res.error?.code === "23505") return false;
  check(res);
  return true;
}

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { databaseConfig, messageLifecycleConfig } from "@/config";
import { BUCKETS, MAX_INTERRUPTED, REASON, STUCK_MS, WAITING, type Bucket } from "@/modules/conversations/rules";
import { ConflictError, DatabaseError, PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import { storable } from "@/shared/text";
import type {
  ActionRow,
  ActionStatus,
  ChannelRow,
  CommentActionRow,
  ConversationRow,
  ConversationStatus,
  DraftRow,
  DraftSource,
  MessageRow,
  Platform,
  ReportRow,
  Role,
  SyncGap,
  WorkspaceRow,
} from "@/shared/types";

let sb: SupabaseClient | null = null;

/** Server-only client with the service role. Never import this into a client component. */
/** The database itself stops a statement long before this. */
export const DB_TIMEOUT_MS = 30_000;

export function db(): SupabaseClient {
  if (!sb) {
    const c = databaseConfig();
    sb = createClient(c.url, c.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      // Without a limit, one answer that never comes holds its route for as long as the host allows.
      global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(DB_TIMEOUT_MS) }) },
    });
  }
  return sb;
}

type DbError = { message: string; code?: string };

export function check<T>(res: { data: T; error: DbError | null }): T {
  if (res.error) throw new DatabaseError(res.error.message, res.error.code);
  return res.data;
}

export function checkCount(res: { count: number | null; error: DbError | null }): number {
  if (res.error) throw new DatabaseError(res.error.message, res.error.code);
  return res.count ?? 0;
}

// ---------- Workspaces ----------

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
  patch: Partial<Pick<WorkspaceRow, "name" | "brand" | "policy" | "auto_reply_enabled" | "telegram_chat_id" | "telegram_link_code">>,
) {
  check(await db().from("workspaces").update(patch).eq("id", id));
}

export async function findWorkspaceByLinkCode(code: string): Promise<WorkspaceRow | null> {
  return check(
    await db().from("workspaces").select("*").eq("telegram_link_code", code).maybeSingle(),
  ) as WorkspaceRow | null;
}

// ---------- Channels ----------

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

/** A channel by id, only if it belongs to the workspace. For ids that come from a request. */
export async function findOwnChannel(workspaceId: string, id: string): Promise<ChannelRow | null> {
  return check(await db().from("channels").select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle()) as ChannelRow | null;
}

/**
 * Connects a page: the only way a channel becomes active (SQL function in migration 0014). A row
 * belongs to one workspace for good. When another workspace had the page before, that one keeps
 * its row and its history, closed, and this one gets a row of its own.
 */
export async function connectChannel(c: Pick<ChannelRow, "workspace_id" | "platform" | "external_id" | "page_id" | "name" | "username" | "access_token">, actor: string): Promise<ChannelRow> {
  for (let i = 0; ; i++) {
    const res = await db().rpc("connect_channel", {
      p_workspace: c.workspace_id, p_platform: c.platform, p_external_id: c.external_id, p_page_id: c.page_id, p_name: c.name, p_username: c.username, p_access_token: c.access_token, p_actor: actor,
    });
    if (res.error?.code === "SK001") throw new ConflictError(`${c.name} متربطة بالفعل في مساحة عمل تانية`, "channel_elsewhere", { name: c.name });
    if (res.error?.code === "SK002") throw new ConflictError(`فيه رد لسه بيتبعت على ${c.name} من مكانها القديم. استنى دقيقة واربطها تاني.`, "page_busy", { name: c.name });
    // 40P01: work of the old workspace held a conversation that the move wanted. Nothing changed; it is free a moment later.
    if (res.error?.code === "40P01" && i < 3) continue;
    return (check(res) as ChannelRow[])[0];
  }
}

/** Lets a page go: its token is deleted, and nothing can be sent on it. Its history stays. False when it was gone already. */
export async function releaseChannel(workspaceId: string, id: string): Promise<boolean> {
  const patch = { status: "disconnected", access_token: null, released_at: new Date().toISOString() };
  return (check(await db().from("channels").update(patch).eq("workspace_id", workspaceId).eq("id", id).neq("status", "disconnected").select("id")) as { id: string }[]).length === 1;
}

export async function updateChannel(
  id: string,
  patch: Partial<Pick<ChannelRow, "name" | "username" | "status" | "error" | "access_token" | "synced_at" | "messages_from">>,
) {
  check(await db().from("channels").update(patch).eq("id", id));
}

// ---------- Conversations ----------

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

/** A conversation by id, only if it belongs to the workspace. For ids that come from a request. */
export async function findConversation(workspaceId: string, id: string): Promise<ConversationRow | null> {
  return check(
    await db().from("conversations").select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle(),
  ) as ConversationRow | null;
}

/** Several conversations of the workspace; ids from anywhere else are left out. */
export async function findConversationsById(workspaceId: string, ids: string[]): Promise<ConversationRow[]> {
  if (!ids.length) return [];
  return check(await db().from("conversations").select("*").eq("workspace_id", workspaceId).in("id", ids.slice(0, 200))) as ConversationRow[];
}

/** One person's conversations on one of the workspace's channels, newest first. */
export async function listContactConversations(workspaceId: string, channelId: string, contactId: string, kinds: ConversationRow["kind"][], limit = 50): Promise<ConversationRow[]> {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("channel_id", channelId)
      .eq("contact_id", contactId)
      .in("kind", kinds)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as ConversationRow[];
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

/** Comment threads on a channel still waiting for an answer, newest first. `untouched`: only those nobody has worked on yet. */
export async function listOpenComments(channelId: string, sinceIso: string, untouched = false, limit = 100): Promise<ConversationRow[]> {
  return check(
    await db()
      .from("conversations")
      .select("*")
      .eq("channel_id", channelId)
      .eq("kind", "comment")
      .in("status", untouched ? ["new"] : ["new", "pending_approval", "needs_owner", "error"])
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
  await move(free.filter((id) => worn.has(id)), { status: "needs_owner", decision_reason: REASON.interrupted });
  return move(free.filter((id) => !worn.has(id)), { decision_reason: to });
}

/** When a stored message was written, by the platform's clock. */
export async function messageTime(id: string): Promise<string | null> {
  const row = check(await db().from("messages").select("created_at").eq("id", id).maybeSingle()) as { created_at: string } | null;
  return row?.created_at ?? null;
}

/** Atomically moves a conversation from one status to another. False if it is no longer in `from`. */
export async function claimStatus(id: string, from: ConversationStatus, patch: Partial<Pick<ConversationRow, "status" | "decision_reason" | "error">>): Promise<boolean> {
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
      .eq("decision_reason", REASON.backlog)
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
    .eq("decision_reason", REASON.backlog);
  return checkCount(res);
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
      .in("decision_reason", [REASON.noWords, REASON.otherAutomation])
      .gte("last_inbound_at", sinceIso)
      .order("last_inbound_at", { ascending: false })
      .limit(limit),
  ) as ConversationRow[];
}

/** The same rule as isStuck, as database filters: waiting for the owner includes stuck; "auto" leaves it out. */
function stuckFilters() {
  const t = new Date(Date.now() - STUCK_MS).toISOString();
  return {
    waiting: `status.in.(${WAITING.join(",")}),and(status.eq.new,kind.eq.message,last_inbound_at.lt.${t}),and(status.eq.new,decision_reason.is.null,last_inbound_at.lt.${t})`,
    notStuck: `last_inbound_at.is.null,last_inbound_at.gte.${t},and(kind.eq.comment,decision_reason.not.is.null)`,
  };
}

/** What to look at first, whatever state it is in. */
export type Focus = "unread" | "important" | "mine";

export interface InboxFilter {
  focus?: Focus;
  /** Whose, for "mine". */
  userId?: string;
  platform?: Platform;
  kind?: "comment" | "message";
  bucket?: Bucket;
  search?: string;
  limit?: number;
  /** Only what comes below this one in the list. */
  after?: { at: string; id: string };
}

export async function listConversations(workspaceId: string, f: InboxFilter = {}): Promise<ConversationRow[]> {
  let q = db()
    .from("conversations")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("last_message_at", { ascending: false })
    .order("id", { ascending: false }) // two can have the same time: their order must not change between pages
    .limit(f.limit ?? 80);
  if (f.after) q = q.or(`last_message_at.lt.${f.after.at},and(last_message_at.eq.${f.after.at},id.lt.${f.after.id})`);
  if (f.platform) q = q.eq("platform", f.platform);
  if (f.kind) q = q.eq("kind", f.kind);
  if (f.bucket === "wait") q = q.or(stuckFilters().waiting);
  else if (f.bucket && f.bucket !== "all") q = q.in("status", BUCKETS[f.bucket]);
  if (f.bucket === "auto") q = q.or(stuckFilters().notStuck);
  if (f.focus === "unread") q = q.eq("unread", true);
  if (f.focus === "important") q = q.eq("priority", 2);
  if (f.focus === "mine") q = q.eq("assigned_to", f.userId ?? "");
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
    return checkCount(res);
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

/** How many open conversations each focus would show. Null before migration 0012. */
export async function countFocus(workspaceId: string, userId: string): Promise<Record<Focus, number> | null> {
  const count = async (column: string, value: unknown) =>
    checkCount(
      await db().from("conversations").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).in("status", [...WAITING, "new"]).eq(column, value as string),
    );
  try {
    const [unread, important, mine] = await Promise.all([count("unread", true), count("priority", 2), count("assigned_to", userId)]);
    return { unread, important, mine };
  } catch (err) {
    log.error("[inbox] unread and assigned not counted:", err);
    return null;
  }
}

/** Gives a conversation to someone of the team, or to nobody. */
export async function setAssignee(workspaceId: string, id: string, userId: string | null) {
  check(await db().from("conversations").update({ assigned_to: userId }).eq("workspace_id", workspaceId).eq("id", id));
}

/** Read up to `upTo`: what came in after that is still new. Null: not read. */
export async function setReadUpTo(workspaceId: string, id: string, upTo: string | null) {
  check(await db().from("conversations").update({ read_at: upTo }).eq("workspace_id", workspaceId).eq("id", id));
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

/** What the inbox overview counts: this workspace's conversations since a time. */
export async function listConversationFacts(workspaceId: string, sinceIso: string): Promise<ConversationFacts[]> {
  return check(
    await db()
      .from("conversations")
      .select("status,kind,category,decision_reason,last_inbound_at,created_at")
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceIso)
      .limit(5000),
  ) as ConversationFacts[];
}

export type ConversationFacts = Pick<ConversationRow, "status" | "kind" | "category" | "decision_reason" | "last_inbound_at" | "created_at">;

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

/**
 * Leaves out messages that were deleted: their rows stay, without words. Every reader goes through
 * this, except the screen that shows that something was deleted.
 */
const visible = <Q extends { is(column: string, value: null): Q }>(q: Q): Q => (messageLifecycleConfig().on ? q.is("deleted_at", null) : q);

/** The latest messages of a conversation, oldest first. `withDeleted`: only to show them as deleted. */
export async function recentMessages(conversationId: string, limit: number, o: { withDeleted?: boolean } = {}): Promise<MessageRow[]> {
  const q = db().from("messages").select("*").eq("conversation_id", conversationId);
  const rows = check(await (o.withDeleted ? q : visible(q)).order("created_at", { ascending: false }).limit(limit)) as MessageRow[];
  return rows.reverse();
}

/** The latest messages of a few conversations together, oldest first. */
export async function messagesOf(conversationIds: string[], limit: number): Promise<MessageRow[]> {
  const rows = check(await visible(db().from("messages").select("*").in("conversation_id", conversationIds)).order("created_at", { ascending: false }).limit(limit)) as MessageRow[];
  return rows.reverse();
}

/** The texts of these messages, by id. One that was deleted has no words left. */
export async function textsOfMessages(workspaceId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = check(await db().from("messages").select("id,text").eq("workspace_id", workspaceId).in("id", [...new Set(ids)].slice(0, 200))) as Pick<MessageRow, "id" | "text">[];
  return new Map(rows.map((m) => [m.id, m.text]));
}

export async function lastInboundMessage(conversationId: string): Promise<MessageRow | null> {
  return check(
    await visible(db().from("messages").select("*").eq("conversation_id", conversationId).eq("direction", "in")).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ) as MessageRow | null;
}

// ---------- Drafts ----------

/** Through lib/drafts.ts, which also ends what was asked for the one it replaces. */
export async function insertDraftRow(d: {
  conversation_id: string;
  message_id: string | null;
  text: string;
  model: string;
  confidence: number;
  /** Left out when there are none. */
  sources?: DraftSource[];
}): Promise<DraftRow> {
  return check(await db().from("drafts").insert(d).select("*").single()) as DraftRow;
}

export async function rejectPendingDrafts(conversationId: string): Promise<string[]> {
  const rows = check(
    await db().from("drafts").update({ status: "rejected", decided_at: new Date().toISOString() }).eq("conversation_id", conversationId).eq("status", "pending").select("id"),
  ) as { id: string }[];
  return rows.map((r) => r.id);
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

/** Recent replies the owner edited before sending. Retained for historical access, not automatic model context. */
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

type NewAction = Pick<
  ActionRow,
  "workspace_id" | "channel_id" | "conversation_id" | "message_id" | "draft_id" | "kind" | "idempotency_key" | "text" | "target_id" | "actor_user_id" | "created_by" | "approved_by"
>;

/** SK003: the database refuses a reply on a page the workspace doesn't have (migration 0014). */
const notLive = (e: DbError | null) => (e?.code === "SK003" ? new PageNotLiveError(e.message.includes("page_moved") ? "page_moved" : "channel_not_connected") : null);

/**
 * Claims the right to send one reply. The unique indexes let exactly one caller through:
 * null means the intent was claimed before (and did not certainly fail), or another reply
 * in the conversation is unsettled. Throws a PageNotLiveError when the workspace doesn't have
 * the page any more: looked up by the database in the same moment as the claim.
 */
export async function claimAction(a: NewAction): Promise<ActionRow | null> {
  const started_at = new Date().toISOString();
  const res = await db().from("outbound_actions").insert({ ...a, status: "sending", started_at }).select("*").single();
  if (!res.error) return res.data as ActionRow;
  if (notLive(res.error)) throw notLive(res.error);
  if (res.error.code !== "23505") throw new DatabaseError(res.error.message, res.error.code);
  // Known intent: it may be claimed again only from "failed".
  const before = await findAction(a.idempotency_key);
  if (before?.status !== "failed") return null;
  const again = await db()
    .from("outbound_actions")
    .update({
      status: "sending", attempts: before.attempts + 1, text: a.text, draft_id: a.draft_id, kind: a.kind, actor_user_id: a.actor_user_id, created_by: a.created_by, approved_by: a.approved_by,
      resolved_by: null, error: null, started_at, finished_at: null,
    })
    .eq("id", before.id)
    .eq("status", "failed")
    .select("*");
  if (again.error?.code === "23505") return null;
  if (notLive(again.error)) throw notLive(again.error);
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

// ---------- What was done to comments (lib/moderation.ts) ----------

const commentActions = () => db().from("comment_actions");

/** The latest attempt on a comment. */
export async function lastCommentAction(workspaceId: string, commentId: string): Promise<CommentActionRow | null> {
  return check(await commentActions().select("*").eq("workspace_id", workspaceId).eq("comment_id", commentId).eq("kind", "hide").order("attempt", { ascending: false }).limit(1).maybeSingle()) as CommentActionRow | null;
}

/** Puts an attempt on record. Null when someone else has just started the same one. Throws a PageNotLiveError when the workspace doesn't have the page any more. */
export async function startCommentAction(a: Pick<CommentActionRow, "workspace_id" | "channel_id" | "conversation_id" | "platform" | "page_external_id" | "comment_id" | "attempt" | "actor_user_id">): Promise<CommentActionRow | null> {
  const res = await commentActions().insert({ ...a, started_at: new Date().toISOString() }).select("*").single();
  if (res.error?.code === "23505") return null;
  if (notLive(res.error)) throw notLive(res.error);
  return check(res) as CommentActionRow;
}

/** Writes how it ended, only if it is still in `from`. Null when someone else did first. */
export async function moveCommentAction(id: string, from: CommentActionRow["status"], patch: Partial<Pick<CommentActionRow, "status" | "error" | "finished_at" | "finalized_at">>): Promise<CommentActionRow | null> {
  return (check(await commentActions().update(patch).eq("id", id).eq("status", from).select("*")) as CommentActionRow[])[0] ?? null;
}

export async function listCommentActions(channelId: string, status: CommentActionRow["status"], f: { startedBefore?: string; startedAfter?: string; notFinalized?: boolean } = {}): Promise<CommentActionRow[]> {
  let q = commentActions().select("*").eq("channel_id", channelId).eq("status", status).order("started_at").limit(20);
  if (f.startedBefore) q = q.lt("started_at", f.startedBefore);
  if (f.startedAfter) q = q.gte("started_at", f.startedAfter);
  if (f.notFinalized) q = q.is("finalized_at", null);
  return check(await q) as CommentActionRow[];
}

/** Whether any reply went out in this conversation since a moment, whoever sent it. */
export async function repliedSince(conversationId: string, sinceIso: string): Promise<boolean> {
  return (check(await db().from("outbound_actions").select("id").eq("conversation_id", conversationId).eq("status", "sent").gte("finished_at", sinceIso).limit(1)) as { id: string }[]).length > 0;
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
  return checkCount(res);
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

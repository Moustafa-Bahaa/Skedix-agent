import { randomUUID } from "node:crypto";

/**
 * A small in-memory stand-in for Supabase's REST API, used by the reliability tests.
 * It answers the real supabase-js client over a stubbed fetch, so the code under test is
 * unchanged. Every request waits a random moment and then runs as one atomic statement:
 * the same guarantee a single UPDATE or INSERT has in Postgres. The same tests also run
 * against a real Postgres + PostgREST (see tests/helpers/world.ts).
 */
type Row = Record<string, unknown>;

const now = () => new Date().toISOString();

const DEFAULTS: Record<string, () => Row> = {
  workspaces: () => ({ brand: {}, policy: {}, auto_reply_enabled: false, telegram_chat_id: null, telegram_link_code: null }),
  channels: () => ({ username: null, access_token: null, status: "active", error: null, synced_at: null, sync_gaps: [], sync_rev: 0, released_at: null, moved_at: null, messages_from: null }),
  conversations: () => ({
    assigned_to: null, read_at: null,
    contact_id: null, contact_name: null, post_id: null, post_text: null, status: "new", category: null,
    classification: null, decision_reason: null, error: null, last_message_at: now(), last_inbound_at: null, last_message_text: null,
  }),
  messages: () => ({ external_id: null, author_name: null, sent_by: "contact", processing_until: null, processing_attempts: 0 }),
  drafts: () => ({ message_id: null, final_text: null, model: null, confidence: null, status: "pending", sent_external_id: null, error: null, decided_at: null }),
  action_log: () => ({ ref_id: null, detail: {}, workspace_id: null }),
  agent_executions: () => ({
    message_id: null, status: "running", stage: "received", outcome: null, reason: null, steps: [], model_calls: 0, input_tokens: 0, output_tokens: 0,
    error: null, error_kind: null, cancel_requested: false, finished_at: null,
  }),
  tool_executions: () => ({
    conversation_id: null, agent_execution_id: null, risk: null, status: "running", error_code: null, error: null, detail: null, ms: null, finished_at: null,
  }),
  llm_calls: () => ({ agent_execution_id: null, error_kind: null, input_tokens: 0, output_tokens: 0 }),
  knowledge_documents: () => ({ source_ref: null, valid_from: null, valid_until: null, version: 1, created_by: null, updated_by: null, updated_at: now() }),
  knowledge_items: () => ({
    body: "", data: {}, terms: [], source_type: "owner", source_ref: null, document_id: null, position: null, valid_from: null, valid_until: null,
    confirmed_at: now(), version: 1, created_by: null, updated_by: null, updated_at: now(),
  }),
  workspace_memories: () => ({ conversation_id: null, expires_at: null }),
  approval_requests: () => ({
    message_id: null, draft_id: null, agent_execution_id: null, content: null, risk_reasons: [], status: "pending", decided_by: null, decided_at: null, note: null, created_by: null, executed_by: null,
    execution_started_at: null, executed_at: null, error: null, error_code: null,
  }),
  jobs: () => ({
    payload: {}, priority: 50, status: "queued", once: false, concurrency_key: null, attempts: 0, run_at: now(), locked_by: null, lease_until: null, cancel_requested: false,
    result: null, error: null, error_kind: null, history: [], finished_at: null,
  }),
  inbound_events: () => ({
    status: "received", result: null, event: null, raw: null, conversation_id: null, message_id: null, attempts: 1, claimed_until: null,
    next_attempt_at: now(), error: null, error_kind: null, retryable: true, occurred_at: null, processed_at: null,
  }),
  comment_actions: () => ({ kind: "hide", attempt: 1, status: "pending", actor_user_id: null, error: null, started_at: now(), finished_at: null, finalized_at: null }),
  outbound_actions: () => ({
    message_id: null, draft_id: null, status: "sending", attempts: 1, actor_user_id: null, created_by: null, approved_by: null, resolved_by: null, external_id: null,
    error: null, started_at: now(), finished_at: null, finalized_at: null,
  }),
};

const has = (...cols: string[]) => (r: Row) => cols.every((c) => r[c] !== null && r[c] !== undefined);
const open = (r: Row) => r.status === "pending" || r.status === "approved";
const UNIQUE: { table: string; cols: string[]; where?: (r: Row) => boolean }[] = [
  { table: "channels", cols: ["workspace_id", "platform", "external_id"] },
  { table: "channels", cols: ["platform", "external_id"], where: (r) => r.status !== "disconnected" },
  { table: "conversations", cols: ["channel_id", "kind", "thread_key"] },
  { table: "messages", cols: ["conversation_id", "external_id"], where: has("external_id") },
  { table: "action_log", cols: ["id"] },
  { table: "inbound_events", cols: ["channel_id", "type", "external_id"], where: has("external_id") },
  { table: "approval_requests", cols: ["draft_id"], where: (r) => open(r) && r.draft_id != null },
  { table: "approval_requests", cols: ["conversation_id", "tool"], where: (r) => open(r) && r.draft_id == null },
  { table: "jobs", cols: ["dedupe_key"], where: (r) => r.status === "queued" || r.status === "running" },
  { table: "jobs", cols: ["dedupe_key"], where: (r) => r.once === true },
  { table: "jobs", cols: ["concurrency_key"], where: (r) => r.status === "running" && r.concurrency_key != null },
  { table: "comment_actions", cols: ["workspace_id", "comment_id", "kind", "attempt"] },
  { table: "outbound_actions", cols: ["idempotency_key"] },
  { table: "outbound_actions", cols: ["conversation_id"], where: (r) => r.status === "sending" || r.status === "unknown" },
];

const OPEN = ["new", "pending_approval", "needs_owner", "error"];
const MOVED = "the page moved to another workspace";

class PgError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const isTime = (s: string) => /^\d{4}-\d\d-\d\dT/.test(s);
function compare(a: unknown, b: string): number {
  if (typeof a === "string" && isTime(a) && isTime(b)) return Date.parse(a) - Date.parse(b);
  if (typeof a === "number") return a - Number(b);
  return String(a) < b ? -1 : String(a) > b ? 1 : 0;
}

/** Splits "a,b(c,d),e" on commas outside brackets and quotes. */
function split(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (ch === "," && !depth && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s);

function test(value: unknown, expr: string): boolean {
  if (expr.startsWith("not.")) {
    const e = expr.slice(4);
    return e === "is.null" ? value != null : value != null && !test(value, e);
  }
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const arg = expr.slice(dot + 1);
  if (op === "is") return arg === "null" ? value == null : String(value) === arg;
  if (value == null) return false; // SQL: NULL never matches
  if (op === "eq") return isTime(arg) ? compare(value, arg) === 0 : String(value) === unquote(arg);
  if (op === "neq") return String(value) !== unquote(arg);
  if (op === "ov") return split(arg.slice(1, -1)).map(unquote).some((x) => (value as unknown[]).includes(x));
  if (op === "in") return split(arg.slice(1, -1)).map(unquote).includes(String(value));
  if (op === "lt") return compare(value, arg) < 0;
  if (op === "lte") return compare(value, arg) <= 0;
  if (op === "gt") return compare(value, arg) > 0;
  if (op === "gte") return compare(value, arg) >= 0;
  if (op === "like" || op === "ilike") {
    const re = arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, "[\\s\\S]*");
    return new RegExp(`^${re}$`, op === "ilike" ? "i" : "").test(String(value));
  }
  throw new PgError("PGRST100", `fake: operator ${op}`);
}

function logic(row: Row, body: string, mode: "or" | "and"): boolean {
  const parts = split(body).map((p) => {
    const m = p.match(/^(or|and)\(([\s\S]*)\)$/);
    if (m) return logic(row, m[2], m[1] as "or" | "and");
    const dot = p.indexOf(".");
    return test(row[p.slice(0, dot)], p.slice(dot + 1));
  });
  return mode === "or" ? parts.some(Boolean) : parts.every(Boolean);
}

/** What migration 0012 leaves to the database: worked out from the row, whatever was written. */
function generated(table: string, r: Row): Row {
  if (table !== "conversations") return r;
  const c = r.classification as { isHostile?: boolean; mentionsMoneyOrPromise?: boolean } | null;
  const at = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);
  r.unread = Boolean(r.last_inbound_at) && (!r.read_at || at(r.last_inbound_at) > at(r.read_at));
  r.priority = ["complaint", "job_request"].includes(r.category as string) || c?.isHostile || r.decision_reason === "send: outcome unknown" ? 2 : c?.mentionsMoneyOrPromise || r.kind === "message" ? 1 : 0;
  return r;
}

export class FakePostgrest {
  tables: Record<string, Row[]> = {};
  t(name: string) {
    return (this.tables[name] ??= []);
  }

  /** The triggers of migration 0014, and its key: a conversation is on a page of its own workspace. */
  private triggers(table: string, next: Row, changed: Row) {
    const page = this.t("channels").find((c) => c.id === next.channel_id);
    if ((table === "outbound_actions" && changed.status === "sending") || (table === "comment_actions" && next === changed)) {
      const conv = this.t("conversations").find((c) => c.id === next.conversation_id);
      if (!page || page.workspace_id !== next.workspace_id || conv?.channel_id !== page.id || page.moved_at) throw new PgError("SK003", "page_moved");
      if (page.status !== "active") throw new PgError("SK003", "channel_not_connected");
    }
    const stray = table === "conversations" ? page && page.workspace_id !== next.workspace_id : table === "channels" && this.t("conversations").some((c) => c.channel_id === next.id && c.workspace_id !== next.workspace_id);
    if (stray) throw new PgError("23503", 'violates foreign key constraint "conversations_channel_workspace_fkey"');
    if (table === "conversations" && page?.moved_at && OPEN.includes(changed.status as string)) Object.assign(next, { status: "done", decision_reason: MOVED, error: null });
  }

  private connectChannel(a: Row): Row[] {
    const page = this.t("channels").filter((c) => c.platform === a.p_platform && c.external_id === a.p_external_id);
    const others = page.filter((c) => c.workspace_id !== a.p_workspace);
    if (others.some((c) => c.status !== "disconnected")) throw new PgError("SK001", "channel_elsewhere");
    const t = Date.now();
    const ms = (v: unknown) => (v ? Date.parse(v as string) : NaN);
    const start: Row = {};
    let transfer: Row | null = null;
    for (const prev of others.filter((c) => !c.moved_at)) {
      const mine = this.t("outbound_actions").filter((o) => o.channel_id === prev.id);
      if (mine.some((o) => (o.status === "sending" && ms(o.started_at) > t - 360_000) || (o.status === "sent" && !o.finalized_at && ms(o.finished_at) > t - 60_000))) throw new PgError("SK002", "page_busy");
      const hides = this.t("comment_actions").filter((o) => o.channel_id === prev.id && o.status === "pending");
      if (hides.some((o) => ms(o.started_at) > t - 360_000)) throw new PgError("SK002", "page_busy");
      hides.forEach((o) => Object.assign(o, { status: "unknown", error: "interrupted while hiding", finished_at: now() }));
      const letGo = ms(prev.released_at) || t;
      const convs = this.t("conversations").filter((c) => c.channel_id === prev.id);
      const ids = convs.map((c) => c.id);
      const open = convs.filter((c) => OPEN.includes(c.status as string));
      const from = Math.min(
        ms(prev.synced_at) || letGo, ...open.filter((c) => c.kind === "comment" && ms(c.last_inbound_at) > letGo - 86400_000).map((c) => ms(c.last_inbound_at)),
        ...(prev.sync_gaps as { since: string }[]).map((g) => ms(g.since)),
      );
      Object.assign(start, { synced_at: new Date(Math.max(from, t - 7 * 86400_000)).toISOString(), messages_from: new Date(Math.max(letGo - 86400_000, t - 7 * 86400_000)).toISOString() });
      Object.assign(prev, { moved_at: now(), access_token: null, sync_gaps: [] });
      mine.filter((o) => o.status === "sending").forEach((o) => Object.assign(o, { status: "unknown", error: "interrupted while sending", finished_at: now() }));
      this.t("approval_requests").filter((r) => ids.includes(r.conversation_id) && ["pending", "approved"].includes(r.status as string) && !r.execution_started_at).forEach((r) => Object.assign(r, { status: "cancelled", note: MOVED }));
      const drafts = this.t("drafts").filter((d) => d.status === "pending" && ids.includes(d.conversation_id));
      drafts.forEach((d) => Object.assign(d, { status: "rejected", decided_at: now() }));
      this.t("agent_executions").filter((e) => e.status === "running" && ids.includes(e.conversation_id)).forEach((e) => (e.cancel_requested = true));
      this.t("inbound_events").filter((e) => e.channel_id === prev.id && !e.message_id && ["received", "failed"].includes(e.status as string) && e.retryable).forEach((e) => Object.assign(e, { status: "failed", retryable: false, error: MOVED, error_kind: "refused", claimed_until: null }));
      this.t("jobs").filter((j) => j.workspace_id === prev.workspace_id && j.status === "queued" && (j.payload as Row).channelId === prev.id).forEach((j) => Object.assign(j, { status: "cancelled", cancel_requested: true, finished_at: now() }));
      open.forEach((c) => Object.assign(c, { status: "done", decision_reason: MOVED, error: null }));
      transfer = this.insert("channel_transfers", {
        platform: a.p_platform, external_id: a.p_external_id, from_workspace: prev.workspace_id, to_workspace: a.p_workspace, from_channel: prev.id, to_channel: null, actor_user_id: a.p_actor, released_at: prev.released_at,
        closed_conversations: open.length, dropped_drafts: drafts.length,
      });
      this.insert("action_log", { workspace_id: prev.workspace_id, kind: "page_moved_out", ref_id: prev.id, detail: { transfer: transfer.id, page: prev.name, platform: a.p_platform, closed_conversations: open.length, dropped_drafts: drafts.length } });
    }
    const fields = { page_id: a.p_page_id, name: a.p_name, username: a.p_username, access_token: a.p_access_token, status: "active", error: null, released_at: null, moved_at: null };
    let own = page.find((c) => c.workspace_id === a.p_workspace);
    if (own) Object.assign(own, fields);
    else own = this.insert("channels", { workspace_id: a.p_workspace, platform: a.p_platform, external_id: a.p_external_id, ...fields });
    if (transfer) {
      Object.assign(own, start, { sync_gaps: [], sync_rev: Number(own.sync_rev) + 1 });
      transfer.to_channel = own.id;
      this.insert("action_log", { workspace_id: a.p_workspace, kind: "page_moved_in", ref_id: own.id, detail: { transfer: transfer.id, page: a.p_name, platform: a.p_platform, actor: a.p_actor } });
    }
    return [own];
  }

  private guard(table: string, next: Row, self?: Row) {
    for (const u of UNIQUE) {
      if (u.table !== table || (u.where && !u.where(next))) continue;
      const clash = this.t(table).find((r) => r !== self && (!u.where || u.where(r)) && u.cols.every((c) => r[c] === next[c]));
      if (clash) throw new PgError("23505", `duplicate key value violates unique constraint on ${table}(${u.cols})`);
    }
  }

  insert(table: string, row: Row): Row {
    const full = generated(table, { id: randomUUID(), created_at: now(), ...(DEFAULTS[table]?.() ?? {}), ...row });
    this.triggers(table, full, full);
    this.guard(table, full);
    this.t(table).push(full);
    return full;
  }

  private saveDocument(a: Row): unknown {
    const fields = { title: a.p_title, content: a.p_content, source_ref: a.p_source_ref, valid_from: a.p_valid_from, valid_until: a.p_valid_until, updated_by: a.p_actor };
    let doc: Row | undefined;
    if (a.p_id === null) doc = this.insert("knowledge_documents", { workspace_id: a.p_workspace, ...fields, created_by: a.p_actor });
    else {
      doc = this.t("knowledge_documents").find((d) => d.id === a.p_id && d.workspace_id === a.p_workspace && d.version === a.p_version);
      if (!doc) return [];
      Object.assign(doc, fields, { version: Number(doc.version) + 1, updated_at: now() });
      this.tables.knowledge_items = this.t("knowledge_items").filter((k) => k.document_id !== doc!.id);
    }
    for (const p of a.p_parts as Row[]) {
      this.insert("knowledge_items", {
        workspace_id: doc.workspace_id, kind: "document", title: doc.title, body: p.body, terms: p.terms, source_type: "document", source_ref: doc.source_ref, document_id: doc.id,
        position: p.position, valid_from: doc.valid_from, valid_until: doc.valid_until, version: doc.version, created_by: doc.created_by, updated_by: doc.updated_by,
      });
    }
    return [doc];
  }

  private enqueueJobs(rows: Row[]): Row[] {
    return rows.flatMap((r) => {
      try {
        return [this.insert("jobs", { ...r, run_at: r.run_at ?? now() })];
      } catch (e) {
        if ((e as PgError).code === "23505") return []; // on conflict do nothing
        throw e;
      }
    });
  }

  private claimJobs(a: Row): Row[] {
    const all = this.t("jobs");
    const t = Date.now();
    for (const j of all.filter((r) => r.status === "running" && Date.parse(r.lease_until as string) < t)) {
      const over = j.cancel_requested || Number(j.attempts) >= Number(j.max_attempts);
      Object.assign(j, {
        status: j.cancel_requested ? "cancelled" : over ? "failed" : "queued", finished_at: over ? now() : null, error: "the worker was cut off", error_kind: "interrupted", locked_by: null, lease_until: null,
        run_at: new Date(t).toISOString(), history: [...(j.history as unknown[]), { n: j.attempts, at: now(), outcome: "interrupted" }],
      });
    }
    const rank = (j: Row) => Number(j.priority) - (t - Date.parse(j.run_at as string)) / 60_000;
    const out: Row[] = [];
    for (const j of all.filter((r) => r.status === "queued" && Date.parse(r.run_at as string) <= t).sort((x, y) => rank(x) - rank(y))) {
      if (out.length >= Number(a.p_limit)) break;
      if (j.concurrency_key && all.some((r) => r.status === "running" && r.concurrency_key === j.concurrency_key)) continue;
      Object.assign(j, { status: "running", attempts: Number(j.attempts) + 1, locked_by: a.p_worker, lease_until: new Date(t + Number(a.p_lease_seconds) * 1000).toISOString() });
      out.push(j);
    }
    return out;
  }

  private countHit(a: Row): number {
    const r = this.t("rate_limits").find((x) => x.key === a.p_key);
    if (!r) return Number(this.insert("rate_limits", { key: a.p_key, window_start: now(), hits: 1 }).hits);
    const over = Date.parse(r.window_start as string) < Date.now() - Number(a.p_window_seconds) * 1000;
    Object.assign(r, over ? { hits: 1, window_start: now() } : { hits: Number(r.hits) + 1 });
    return Number(r.hits);
  }

  private rpc(name: string, a: Row): unknown {
    if (name === "enqueue_jobs") return this.enqueueJobs(a.p_jobs as Row[]);
    if (name === "connect_channel") return this.connectChannel(a);
    if (name === "count_hit") return this.countHit(a);
    if (name === "claim_jobs") return this.claimJobs(a);
    if (name === "save_knowledge_document") return this.saveDocument(a);
    if (name !== "record_inbound_message") throw new PgError("PGRST202", `fake: function ${name}`);
    const dup = this.t("messages").find((m) => m.conversation_id === a.p_conversation && m.external_id === a.p_external_id);
    if (dup) return [];
    const conv = this.t("conversations").find((c) => c.id === a.p_conversation)!;
    const msg = this.insert("messages", {
      conversation_id: a.p_conversation, workspace_id: conv.workspace_id, direction: "in", sent_by: "contact",
      external_id: a.p_external_id, text: a.p_text, author_name: a.p_author, created_at: a.p_created_at,
    });
    const at = a.p_created_at as string;
    if (!conv.last_inbound_at || compare(conv.last_inbound_at, at) <= 0) conv.last_message_text = a.p_text;
    if (!conv.last_inbound_at || compare(conv.last_inbound_at, at) < 0) conv.last_inbound_at = at;
    if (!conv.last_message_at || compare(conv.last_message_at, at) < 0) conv.last_message_at = at;
    const next = { ...conv, status: "new", error: null, decision_reason: a.p_reason ?? null };
    this.triggers("conversations", next, next);
    Object.assign(conv, next);
    return [msg];
  }

  /** Runs one request as one atomic statement. */
  handle(method: string, url: URL, headers: Headers, body: unknown): Response {
    // Postgres can store neither NUL nor half a surrogate pair.
    if (/\\u0000|\\ud[89a-f][0-9a-f]{2}/i.test(JSON.stringify(body ?? null))) return Response.json({ code: "22P05", message: "unsupported Unicode escape sequence" }, { status: 400 });
    const path = url.pathname.replace(/^.*\/rest\/v1\//, "");
    try {
      if (path.startsWith("rpc/")) return Response.json(this.rpc(path.slice(4), body as Row));
      const table = path;
      const p = url.searchParams;
      const prefer = headers.get("prefer") ?? "";
      const single = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
      const match = (r: Row) => {
        for (const [k, v] of p) {
          if (["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k)) continue;
          if (k === "or" || k === "and") {
            if (!logic(r, v.slice(1, -1), k)) return false;
          } else if (k.includes(".")) {
            const [rel, col] = k.split(".");
            const parent = this.t(rel).find((x) => x.id === r[`${rel.replace(/s$/, "")}_id`]);
            if (!parent || !test(parent[col], v)) return false;
          } else if (!test(r[k], v)) return false;
        }
        return true;
      };

      this.t(table).forEach((r) => generated(table, r)); // tests write rows directly too
      let rows: Row[];
      if (method === "GET" || method === "HEAD") {
        rows = this.t(table).filter(match);
        const order = p.get("order");
        if (order) {
          const keys = order.split(",").map((o) => o.split("."));
          rows = [...rows].sort((a, b) => {
            for (const [c, dir] of keys) {
              const d = a[c] == null ? 1 : b[c] == null ? -1 : compare(a[c], String(b[c]));
              if (d) return dir === "desc" ? -d : d;
            }
            return 0;
          });
        }
      } else if (method === "POST") {
        rows = [];
        for (const r of Array.isArray(body) ? body : [body]) {
          try {
            rows.push(this.insert(table, r as Row));
          } catch (e) {
            if (!(prefer.includes("resolution=ignore-duplicates") && (e as PgError).code === "23505")) throw e;
          }
        }
      } else if (method === "PATCH") {
        // Real PostgREST applies an or() filter again to the updated row, so a returning update can't be trusted with one.
        if (p.has("or") && prefer.includes("return=representation")) throw new PgError("PGRST100", "fake: or() in a returning update");
        rows = this.t(table).filter(match);
        for (const r of rows) {
          const next = { ...r, ...(body as Row) };
          this.triggers(table, next, body as Row);
          this.guard(table, next, r);
          generated(table, Object.assign(r, next));
        }
      } else if (method === "DELETE") {
        rows = this.t(table).filter(match);
        this.tables[table] = this.t(table).filter((r) => !rows.includes(r));
        if (table === "knowledge_documents") this.tables.knowledge_items = this.t("knowledge_items").filter((k) => !rows.some((d) => d.id === k.document_id)); // on delete cascade
      } else throw new PgError("PGRST000", `fake: ${method}`);

      const total = rows.length;
      const limit = p.get("limit");
      if (limit && method === "GET") rows = rows.slice(Number(p.get("offset") ?? 0), Number(p.get("offset") ?? 0) + Number(limit));
      const h = { "content-type": "application/json", "content-range": `0-${Math.max(0, rows.length - 1)}/${total}` };
      if (method === "HEAD") return new Response(null, { status: 200, headers: h });
      if (method !== "GET" && !prefer.includes("return=representation")) return new Response(null, { status: method === "POST" ? 201 : 204 });
      const cols = p.get("select") ?? "*";
      const copy = structuredClone(rows).map((r): Row => (cols.includes("workspaces(*)") ? { ...r, workspaces: this.t("workspaces").find((w) => w.id === r.workspace_id) } : r)).map((r) => (/[*(]/.test(cols) ? r : Object.fromEntries(cols.split(",").map((c) => [c.trim(), r[c.trim()]]))));
      if (single) {
        if (copy.length !== 1) return Response.json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `Results contain ${copy.length} rows` }, { status: 406 });
        return new Response(JSON.stringify(copy[0]), { status: 200, headers: h });
      }
      return new Response(JSON.stringify(copy), { status: 200, headers: h });
    } catch (e) {
      const code = (e as PgError).code ?? "XX000";
      return Response.json({ code, message: (e as Error).message }, { status: code === "23505" ? 409 : 400 });
    }
  }
}

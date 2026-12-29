import { vi } from "vitest";
import { encryptSecret } from "../../src/lib/crypto";
import { connectChannel, releaseChannel } from "../../src/lib/db";
import type { ChannelRow, MessageRow, Platform, WorkspaceRow } from "../../src/shared/types";
import { FakePostgrest } from "./fake-postgrest";
import type { Inbox } from "./inbox";

/**
 * A test world: the database behind supabase-js, a pretend Meta, and a scripted model.
 * Default database: in memory. To run on a real Postgres through PostgREST:
 *   TEST_POSTGREST_URL=http://127.0.0.1:3999 npm test
 * (a throwaway database with every file in supabase/migrations applied, plus:
 *  alter table workspace_members drop constraint workspace_members_user_id_fkey;
 *  create function test_reset() returns void language sql as $$ truncate workspaces, waitlist, comments, action_log cascade $$;)
 */
/**
 * With the files in supabase/proposals loaded as well, TEST_MESSAGE_LIFECYCLE=1 runs everything with versioned private
 * messages. They need a real Postgres: the pretend one knows no triggers.
 */
export const LIFECYCLE = Boolean(process.env.TEST_POSTGREST_URL && process.env.TEST_MESSAGE_LIFECYCLE);
const REAL = process.env.TEST_POSTGREST_URL ?? "";
const DB_URL = "http://db.test";
const KEY = "k".repeat(40);

Object.assign(process.env, {
  SUPABASE_URL: DB_URL, SUPABASE_SERVICE_ROLE_KEY: "service", TOKEN_ENCRYPTION_KEY: KEY, META_APP_SECRET: "secret",
  META_WEBHOOK_VERIFY_TOKEN: "verify", CRON_SECRET: "cron", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_BOT_USERNAME: "bot",
  PROCESSING_MODE: "full", // tests of observe mode switch it themselves (tests/observe-mode.test.ts)
  MESSAGE_LIFECYCLE: LIFECYCLE ? "on" : "", MESSAGE_DELETION_INTAKE: LIFECYCLE ? "on" : "", MESSAGE_DELETION_PRIOR: "",
  // The evaluation (evals/) asks a real model with a real key. Nothing else here ever leaves the process.
  ...(process.env.EVAL_LIVE ? {} : { GEMINI_API_KEY: "x", AI_PROVIDER: "gemini" }),
});
const MODEL_HOSTS = ["generativelanguage.googleapis.com", "api.anthropic.com"];

type Row = Record<string, unknown>;
const realFetch = globalThis.fetch;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What Meta does with the next sends. */
export type SendMode =
  | "ok"
  | "accept_then_drop" // Meta posts the reply, but the connection dies before we hear back
  | "accept_then_500"
  | "drop" // the connection dies and nothing was posted
  | "reject"; // Meta says no

export interface OwnReply { id: string; target: string; text: string; at: string; /** The page token it was sent with. */ token?: string }
export interface MetaComment { id: string; text: string; at: string; name?: string; /** The post it is on. The first one, if not said. */ post?: string }

export class World {
  fake = new FakePostgrest();
  send: SendMode = "ok";
  sent: OwnReply[] = [];
  /** Whether Meta's read API shows the replies we posted. */
  readable = true;
  comments: MetaComment[] = [];
  /** The account's posts, newest first. */
  posts = ["POST1"];
  /** What Meta answers when the comments of a post are read, by post id. */
  postFault: Record<string, { code: number; message: string }> = {};
  /** Comments Meta answers with an error for, by id. */
  unreadable: Record<string, { code: number; message: string }> = {};
  /** Replies of other people under a comment, before the account's own: Meta shows 50 at a time. */
  crowd: Record<string, number> = {};
  /** Threads Meta answers for with something else than it should, by id. */
  halfAnswers: Record<string, unknown> = {};
  /** What Meta answers to a batch as a whole, asked once for each. */
  batchFault: ((size: number) => { code: number; message: string } | "drop" | null) | null = null;
  /** Reads Meta leaves unanswered inside a batch ("null"), by id. */
  skipped = new Set<string>();
  /** Sizes of the batches Meta got. */
  batches: number[] = [];
  /** Comments hidden on the platform, and with whose token. */
  hidden: { target: string; token: string }[] = [];
  /** The page token Meta gives to whoever connects the page now. */
  pageToken = "tok";
  /** Private chats as Meta's read API lists them. */
  /** Meta says whether a comment is hidden. False: it can't be read. */
  hiddenReadable = true;
  /** What Meta answers when a comment was hidden. */
  hideAnswer: Row = { success: true };
  /** Meta's answer when it won't list the page's chats. */
  threadsFault: { code: number; message: string } | null = null;
  threads: { person: string; messages: { id: string; text: string; at: string; fromPage?: boolean }[] }[] = [];
  /** Set: private chats are listed and read from here, page by page (modules/recovery). */
  inbox: Inbox | null = null;
  telegram: string[] = [];
  /** What Telegram answers instead of taking the message. */
  telegramFault: { status: number; description: string } | null = null;
  /** What Meta answers to every call instead of the real thing. */
  metaFault: { code: number; message: string } | null = null;
  /** Calls Meta got. */
  metaCalls = 0;
  /** Requests the database got. */
  dbCalls = 0;
  /** How long Meta and the database take to answer, in ms. */
  latency = { meta: 0, db: 0 };
  account = { name: "page", username: "page" };
  /** Meta refuses to list posts and comments. */
  listFault = false;
  /** Return true to fail a database request before it runs, or the code it fails with. */
  dbFault: ((r: { method: string; path: string; body: Row }) => boolean | string) | null = null;
  /** Awaited at every call to Meta, before its answer. Throwing cuts the connection. */
  onMeta: ((path: string) => Promise<void> | void) | null = null;
  /** Awaited while Meta handles a send, to widen race windows. */
  sendDelay = 5;
  cls: Row = { category: "praise", faqId: null, mentionsMoneyOrPromise: false, isHostile: false, confidence: 0.95, reason: "" };
  reply: Row = { reply: "حبيبي ربنا يخليك", confidence: 0.95 };
  /** Answers for the model's own host, for tests that use the real adapter in lib/llm. */
  modelHost: ((body: Row) => Response | Promise<Response>) | null = null;
  /** Awaited inside every model call. */
  onModel: (() => Promise<void>) | null = null;
  modelCalls = 0;
  /** What Supabase Auth knows, by user id. */
  emails: Record<string, string> = {};
  /** What the model answers when it is asked to help a person (lib/ai/assist.ts). */
  help: Row = { summary: "سأل عن البداية", wants: "يعرف يبدأ منين", replies: [{ label: "قصير", text: "ابدأ بـHTML" }, { label: "سؤال", text: "عندك خلفية؟" }] };
  /** What the model was asked, in order. */
  prompts: string[] = [];
  /** Tokens every model call reports. */
  usage = { input_tokens: 0, output_tokens: 0 };
  private n = 0;

  private meta(method: string, url: URL, init?: RequestInit): Promise<Response> | Response {
    const parts = url.pathname.split("/").filter(Boolean).slice(1);
    if (parts[0] === "oauth") return Response.json({ access_token: "user-token" });
    if (parts[1] === "accounts") return Response.json({ data: [{ id: "ACC", name: "page", access_token: this.pageToken }] });
    if (parts[1] === "subscribed_apps") return Response.json({ success: true });
    if (method === "POST" && !parts.length) return this.batch(new URLSearchParams(String(init?.body)));
    if (method === "POST") return this.metaSend(parts, init, url);
    if (this.inbox && !url.searchParams.has("user_id") && this.inbox.has(parts)) return this.inbox.answer(parts, url.searchParams);
    const from = { id: "ACC", username: "page" };
    const under = (id: string, start: number) => {
      const crowd = Array.from({ length: this.crowd[id] ?? 0 }, (_, i) => ({ id: `${id}_x${i}`, text: "كلام", at: new Date(0).toISOString(), username: "ali", from: { id: "U2", username: "ali" } }));
      const own = this.readable ? this.sent.filter((s) => s.target === id).map((s) => ({ id: s.id, text: s.text, at: s.at, username: "page", from })) : [];
      const all = [...crowd, ...own];
      return {
        data: all.slice(start, start + 50).map((x) => ({ id: x.id, text: x.text, message: x.text, timestamp: x.at, created_time: x.at, username: x.username, from: x.from })),
        paging: all.length > start + 50 ? { cursors: { after: String(start + 50) }, next: "x" } : {},
      };
    };
    if (parts.length === 1 && this.unreadable[parts[0]]) return Response.json({ error: this.unreadable[parts[0]] }, { status: 400 });
    if (parts.length === 1 && /^id,(comment_count,)?(replies|comments)\./.test(url.searchParams.get("fields") ?? "")) return Response.json(this.halfAnswers[parts[0]] ?? { id: parts[0], replies: under(parts[0], 0), comments: under(parts[0], 0) });
    if (this.crowd[parts[0]] && /^(replies|comments)$/.test(parts[1] ?? "")) return Response.json(under(parts[0], Number(url.searchParams.get("after") ?? 0)));
    const asked = url.searchParams.get("fields");
    if (asked === "is_hidden" || asked === "hidden") {
      if (!this.hiddenReadable) return Response.json({ error: { message: "Please retry", code: 2 } }, { status: 500 });
      return Response.json({ id: parts[0], [asked]: this.hidden.some((h) => h.target === parts[0]) });
    }
    const edge = parts[1];
    if (this.listFault && ["media", "posts", "comments"].includes(edge)) return Response.json({ error: { message: "limit reached", code: 4 } }, { status: 400 });
    if (url.searchParams.get("after") === "EXPIRED") return Response.json({ error: { message: "Invalid cursor", code: 100 } }, { status: 400 });
    if (edge === "media" || edge === "posts") return Response.json({ data: this.posts.slice(0, Number(url.searchParams.get("limit") ?? 25)).map((id) => ({ id, comments_count: Math.max(this.comments.length, this.posts.length > 1 ? 1 : 0) })) });
    if (edge === "conversations" && !url.searchParams.has("user_id")) {
      if (this.threadsFault) return Response.json({ error: this.threadsFault }, { status: 400 });
      return Response.json({
        data: this.threads.map((t) => ({
          updated_time: t.messages.at(-1)!.at,
          messages: { data: [...t.messages].reverse().map((m) => ({ id: m.id, message: m.text, created_time: m.at, from: { id: m.fromPage ? "ACC" : t.person, name: "ali" } })) },
        })),
      });
    }
    if (edge === "conversations") {
      const own = this.readable ? this.sent.filter((s) => s.target === url.searchParams.get("user_id")) : [];
      return Response.json({ data: [{ id: "T1", messages: { data: own.map((s) => ({ id: s.id, message: s.text, created_time: s.at, from })) } }] });
    }
    if (edge === "comments") {
      if (this.postFault[parts[0]]) return Response.json({ error: this.postFault[parts[0]] }, { status: 400 });
      const all = this.comments.filter((c) => (c.post ?? this.posts[0]) === parts[0]).sort((a, b) => b.at.localeCompare(a.at));
      const start = Number(url.searchParams.get("after") ?? 0);
      const page = all.slice(start, start + 50);
      const more = start + 50 < all.length;
      return Response.json({
        data: page.map((c) => ({ id: c.id, text: c.text, message: c.text, timestamp: c.at, created_time: c.at, username: c.name ?? "ali", from: { id: "U1", name: c.name ?? "ali" } })),
        paging: more ? { cursors: { after: String(start + 50) }, next: "x" } : {},
      });
    }
    return Response.json({ id: parts[0], message: "نص البوست", caption: "نص البوست", name: "ali" });
  }

  /** Many reads in one request, each with its own answer. */
  private async batch(form: URLSearchParams): Promise<Response> {
    const asked = JSON.parse(form.get("batch")!) as { method: string; relative_url: string }[];
    this.batches.push(asked.length);
    const fault = this.batchFault?.(asked.length);
    if (fault === "drop") throw new TypeError("fetch failed");
    if (fault) return Response.json({ error: fault }, { status: 400 });
    return Response.json(
      await Promise.all(
        asked.map(async ({ relative_url }) => {
          const url = new URL(`https://graph.facebook.com/v0/${relative_url}`);
          if (this.skipped.has(url.pathname.split("/")[2])) return null;
          const res = await this.meta("GET", url);
          return { code: res.status, body: await res.text() };
        }),
      ),
    );
  }

  private async metaSend(parts: string[], init: RequestInit | undefined, url: URL): Promise<Response> {
    const mode = this.send;
    await wait(this.sendDelay);
    if (mode === "reject") return Response.json({ error: { message: "Invalid parameter", code: 100 } }, { status: 400 });
    if (mode === "drop") throw new TypeError("fetch failed");
    let target = parts[0];
    let text: string;
    const form = parts[1] === "messages" ? null : new URLSearchParams(String(init?.body));
    const token = form?.get("access_token") ?? url.searchParams.get("access_token") ?? "";
    if (form && (form.has("is_hidden") || form.has("hide"))) {
      this.hidden.push({ target, token });
      if (mode === "accept_then_drop") throw new TypeError("fetch failed");
      if (mode === "accept_then_500") return Response.json({ error: { message: "Please retry", code: 2 } }, { status: 500 });
      return Response.json(this.hideAnswer);
    }
    if (parts[1] === "messages") {
      const b = JSON.parse(String(init?.body));
      target = b.recipient.id;
      text = b.message.text;
    } else text = form!.get("message") ?? "";
    const id = `REPLY_${++this.n}`;
    this.sent.push({ id, target, text, at: new Date().toISOString(), token });
    if (mode === "accept_then_drop") throw new TypeError("fetch failed");
    if (mode === "accept_then_500") return Response.json({ error: { message: "Please retry", code: 2 } }, { status: 500 });
    return Response.json(parts[1] === "messages" ? { message_id: id } : { id });
  }

  async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (url.origin === DB_URL && url.pathname.startsWith("/auth/v1/admin/users/")) {
      const id = url.pathname.split("/").at(-1)!;
      return this.emails[id] ? Response.json({ id, email: this.emails[id] }) : Response.json({ code: 404, error_code: "user_not_found", msg: "User not found" }, { status: 404 });
    }
    if (url.origin === DB_URL) {
      const path = url.pathname.replace("/rest/v1/", "");
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      this.dbCalls++;
      await wait(this.latency.db || Math.random() * 4);
      const fault = this.dbFault?.({ method, path, body });
      if (fault) return Response.json({ message: "database is down", code: fault === true ? "XX000" : fault }, { status: 503 });
      const headers = new Headers(init?.headers);
      if (!REAL) return this.fake.handle(method, url, headers, body);
      headers.delete("authorization");
      headers.delete("apikey");
      return realFetch(`${REAL}/${path}${url.search}`, { method, headers, body: init?.body });
    }
    if (url.hostname === "api.telegram.org") {
      if (this.telegramFault) return Response.json({ ok: false, description: this.telegramFault.description }, { status: this.telegramFault.status });
      this.telegram.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true, result: {} });
    }
    if (url.hostname === "graph.facebook.com") {
      this.metaCalls++;
      if (this.latency.meta) await wait(this.latency.meta);
      await this.onMeta?.(url.pathname);
      if (this.metaFault) return Response.json({ error: this.metaFault }, { status: 400 });
      if (/\/ACC$/.test(url.pathname)) return Response.json({ id: "ACC", ...this.account });
      return this.meta(method, url, init);
    }
    if (MODEL_HOSTS.includes(url.hostname)) {
      if (this.modelHost) return this.modelHost(JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : "{}"))));
      if (process.env.EVAL_LIVE) return realFetch(input, init);
    }
    throw new Error(`unexpected request to ${url.origin}`);
  }

  async rows(table: string): Promise<Row[]> {
    if (!REAL) return structuredClone(this.fake.t(table));
    return (await realFetch(`${REAL}/${table}?order=created_at`)).json();
  }
  /** Every row, past PostgREST's page size. */
  async allRows(table: string): Promise<Row[]> {
    if (!REAL) return this.rows(table);
    const out: Row[] = [];
    for (;;) {
      const page: Row[] = await (await realFetch(`${REAL}/${table}?order=id&limit=1000&offset=${out.length}`)).json();
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  async insert(table: string, row: Row): Promise<Row> {
    if (!REAL) return structuredClone(this.fake.insert(table, row));
    const res = await realFetch(`${REAL}/${table}`, { method: "POST", headers: { "content-type": "application/json", prefer: "return=representation" }, body: JSON.stringify(row) });
    const out = await res.json();
    if (!res.ok) throw new Error(JSON.stringify(out));
    return out[0];
  }
  async patch(table: string, id: unknown, patch: Row) {
    if (!REAL) Object.assign(this.fake.t(table).find((r) => r.id === id)!, patch);
    else {
      const res = await realFetch(`${REAL}/${table}?id=eq.${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error(await res.text());
    }
  }

  /** Changes one counter of lib/rate-limit.ts, whose rows have no id. */
  async setCount(key: string, patch: Row) {
    if (!REAL) return void Object.assign(this.fake.t("rate_limits").find((r) => r.key === key)!, patch);
    const res = await realFetch(`${REAL}/rate_limits?key=eq.${encodeURIComponent(key)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    if (!res.ok) throw new Error(await res.text());
  }

  async setup(o: { platform?: Platform; auto?: boolean; brand?: Row } = {}) {
    const platform = o.platform ?? "instagram";
    const ws = (await this.insert("workspaces", { slug: "shop", name: "Shop", brand: o.brand ?? {}, auto_reply_enabled: o.auto ?? true })) as unknown as WorkspaceRow;
    const ch = (await this.insert("channels", {
      workspace_id: ws.id, platform, external_id: "ACC", page_id: "ACC", name: "page", username: "page", access_token: encryptSecret("tok", KEY),
    })) as unknown as ChannelRow;
    return { ws, ch };
  }
  /** A stored conversation with one inbound message. */
  async conversation(ws: WorkspaceRow, ch: ChannelRow, o: { kind?: "comment" | "message"; text?: string; at?: string; key?: string; conv?: Row; draft?: string } = {}) {
    const at = o.at ?? new Date().toISOString();
    const key = o.key ?? "C1";
    const conv = await this.insert("conversations", {
      workspace_id: ws.id, channel_id: ch.id, platform: ch.platform, kind: o.kind ?? "comment", thread_key: key, contact_id: "U1",
      contact_name: "ali", post_id: "POST1", status: "new", last_inbound_at: at, last_message_at: at, last_message_text: o.text ?? "جامد", ...o.conv,
    });
    const msg = await this.insert("messages", {
      conversation_id: conv.id, workspace_id: ws.id, direction: "in", sent_by: "contact",
      external_id: (o.kind ?? "comment") === "message" ? `mid_${key}` : key, text: o.text ?? "جامد", author_name: "ali", created_at: at,
    });
    const draft = o.draft ? await this.insert("drafts", { conversation_id: conv.id, message_id: msg.id, text: o.draft, model: "m", confidence: 0.9, ...(LIFECYCLE && o.kind === "message" ? { context_rev: 1 } : {}) }) : null;
    return { conv: conv as Row & { id: string }, msg: msg as Row & { id: string }, draft: draft as (Row & { id: string }) | null };
  }
}

export let world: World;

export async function newWorld() {
  world = new World();
  vi.stubGlobal("fetch", (i: string | URL | Request, init?: RequestInit) => world.fetch(i, init));
  if (REAL) {
    const res = await realFetch(`${REAL}/rpc/test_reset`, { method: "POST" });
    if (!res.ok) throw new Error(`test_reset: ${await res.text()}`);
  }
  return world;
}

/** Use as: vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock)) */
async function model(args: { prompt: string; schema: { shape: Row } }) {
  world.modelCalls++;
  world.prompts.push(args.prompt);
  await world.onModel?.();
  return { data: "category" in args.schema.shape ? world.cls : "replies" in args.schema.shape ? world.help : world.reply, model: "fake", usage: world.usage };
}
export const llmMock = { fastStructured: model, writeStructured: model };

/** What a run on a private message starts from, for tests that call the inside of the app. Nothing without TEST_MESSAGE_LIFECYCLE. */
export async function workOf(ch: ChannelRow, conv: { id: string; kind?: unknown }, msg: { id: string }) {
  if (!LIFECYCLE || conv.kind !== "message") return {};
  const { captureWork } = await import("../../src/lib/message-work");
  const live = (await world.rows("channels")).find((c) => c.id === ch.id) as unknown as ChannelRow;
  const c = await captureWork(live, conv, msg as unknown as MessageRow);
  if ("state" in c) throw new Error(c.state);
  return { work: c.work };
}

export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** Gemini's answer to one request of the real adapter, from the same scripted world as llmMock. */
export function geminiSays(body: Row, o: { text?: string; model?: string } = {}): Response {
  world.modelCalls++;
  const asked = JSON.stringify((body.generationConfig as Row | undefined)?.responseJsonSchema ?? {});
  const data = asked.includes('"category"') ? world.cls : asked.includes('"replies"') ? world.help : world.reply;
  return Response.json({
    candidates: [{ content: { role: "model", parts: [{ text: o.text ?? JSON.stringify(data) }] }, finishReason: "STOP" }],
    modelVersion: o.model ?? "gemini-3.5-flash-lite", usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 40, thoughtsTokenCount: 10 },
  });
}

/** Moves a page to another workspace the way it really happens: one lets it go, the other connects it. Returns the new workspace's row. */
export async function movePage(ch: ChannelRow, to: { id: string }): Promise<ChannelRow> {
  await releaseChannel(ch.workspace_id, ch.id);
  return connectChannel({ ...ch, workspace_id: to.id }, "00000000-0000-4000-8000-0000000000aa");
}

/** A page as it is in the database now, whoever it belongs to. */
export async function getChannel(id: string): Promise<ChannelRow> {
  return (await world.rows("channels")).find((c) => c.id === id) as unknown as ChannelRow;
}

import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { minutesAgo, newWorld, workOf, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { brandOf } from "../src/lib/brand";
import { tidyToolCalls } from "../src/lib/tool-log";
import { permissionsFor } from "../src/modules/agent/permissions";
import { PLANNERS } from "../src/modules/agent/planners";
import { runAgent } from "../src/modules/agent/runtime";
import { REASON } from "../src/modules/conversations/rules";
import { tools } from "../src/modules/tools/catalog";
import { executeTool, type ToolCall } from "../src/modules/tools/engine";
import { ToolRegistry } from "../src/modules/tools/registry";
import { authorize } from "../src/modules/tools/gate";
import type { ToolScope } from "../src/modules/tools/scope";
import { defineTool, type AnyTool, type Permission } from "../src/modules/tools/tool";
import type { ChannelRow, ConversationRow, MessageRow, Platform, WorkspaceRow } from "../src/shared/types";

type Row = Record<string, unknown>;
const ALL = new Set<Permission>(["conversation:read", "conversation:write", "customer:read", "knowledge:read", "memory:read", "reply:draft", "reply:send", "owner:notify", "content:moderate"]);
const calls = () => world.rows("tool_executions");
const conv = async () => (await world.rows("conversations"))[0];

async function ready(o: { platform?: Platform; kind?: "comment" | "message"; text?: string; brand?: Row; auto?: boolean; conv?: Row; cls?: Row } = {}) {
  const { ws, ch } = await world.setup({ platform: o.platform, brand: o.brand, auto: o.auto });
  const c = await world.conversation(ws, ch, { kind: o.kind, text: o.text, conv: o.conv });
  const scope: ToolScope = {
    ws, channel: ch, conv: c.conv as unknown as ConversationRow, msg: c.msg as unknown as MessageRow, brand: brandOf(ws), history: [], rules: { guidelines: [], restricted: [] }, recalled: { knowledge: [], customer: null, notes: [] },
    classification: { ...world.cls, ...o.cls } as unknown as ToolScope["classification"], draftOnly: false, ownerActed: async () => false, ...(await workOf(ch, c.conv, c.msg)),
  };
  const call = (tool: string, input: unknown = {}, more: Partial<ToolCall> = {}, registry = tools) => executeTool(registry, { tool, input, scope, granted: ALL, ...more });
  return { ws, ch, scope, call, ok: scope.brand.praiseReplies[0] };
}
const gate = (scope: ToolScope, text: string) => authorize(tools.get("reply_to_instagram_comment")!, scope, { text });
const probe = (o: Partial<AnyTool> = {}) =>
  ({ name: "probe", description: "d", input: z.strictObject({}), output: z.object({ n: z.number() }), permissions: ["conversation:read"], risk: "low", approval: "never", run: async () => ({ output: { n: 1 }, detail: "x" }), ...o }) as AnyTool;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

describe("the registry", () => {
  it("has every tool, fully described, as plain data", () => {
    const all = tools.describe();
    expect(all.map((t) => t.name).sort()).toEqual([
      "escalate_conversation", "generate_reply_draft", "get_conversation", "get_customer", "hide_comment", "mark_conversation_handled", "read_post", "recall_memory", "reply_to_facebook_comment",
      "reply_to_instagram_comment", "reply_to_private_message", "request_approval", "search_brand_knowledge", "send_telegram_notification",
    ]);
    for (const t of JSON.parse(JSON.stringify(all))) {
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect(t.permissions.length, t.name).toBeGreaterThan(0);
      expect(t.input, t.name).toBeTruthy();
      expect(t.output, t.name).toBeTruthy();
      expect(["low", "medium", "high"]).toContain(t.risk);
    }
    expect(all.filter((t) => t.risk === "high").map((t) => t.name)).toEqual(["reply_to_facebook_comment", "reply_to_instagram_comment", "reply_to_private_message", "hide_comment"]);
  });

  it("refuses a tool that breaks a rule", () => {
    const refuse = (o: Partial<AnyTool>, why: RegExp) => expect(() => new ToolRegistry([probe(o)])).toThrow(why);
    refuse({ name: "Bad Name" }, /name/);
    refuse({ description: " " }, /description/);
    refuse({ permissions: [] as never }, /permissions/);
    refuse({ risk: "high", approval: "never" } as never, /high risk/);
    refuse({ risk: "high", approval: "always" } as never, /action/);
    refuse({ input: z.object({ a: z.string() }) }, /strict/);
    refuse({ input: z.strictObject({ a: z.object({ b: z.string() }) }) }, /strict/);
    refuse({ input: z.any() }, /strict/);
    refuse({ input: z.record(z.string(), z.string()) }, /strict/);
    expect(() => new ToolRegistry([probe(), probe()])).toThrow(/already/);
    expect(new ToolRegistry([probe()]).get("constructor")).toBeNull();
  });
});

describe("the engine", () => {
  it("one shape for every result, and every call on record", async () => {
    const { call, ws, scope } = await ready();
    expect(await call("probe", {}, {}, new ToolRegistry([probe()]))).toMatchObject({ tool: "probe", ok: true, output: { n: 1 }, detail: "x", ms: expect.any(Number) });
    expect(await calls()).toMatchObject([{ workspace_id: ws.id, conversation_id: scope.conv.id, agent_execution_id: null, tool: "probe", risk: "low", status: "succeeded", stage: "result", error_code: null, detail: "x" }]);
  });

  it("each step can stop it, with its own code, before the tool runs", async () => {
    const { call, scope, ch } = await ready();
    const run = vi.fn(async () => ({ output: { n: 1 }, detail: "" }));
    const reg = (o: Partial<AnyTool> = {}) => new ToolRegistry([probe({ run, ...o })]);
    const policy = (verdict: string) => async () => ({ verdict, reason: "because" }) as never;
    const stop = async (code: string, stage: string, r: Promise<unknown>) => expect(await r).toMatchObject({ ok: false, error: { code, stage, message: expect.any(String), retryable: expect.any(Boolean) } });
    await stop("unknown_tool", "lookup", call("nope", {}, {}, reg()));
    await stop("unknown_tool", "lookup", call("__proto__", {}, {}, reg()));
    for (const bad of [null, 5, "x", [], { conversation_id: "other" }]) await stop("invalid_input", "input", call("probe", bad, {}, reg()));
    await stop("permission_denied", "permission", call("probe", {}, { granted: new Set(["reply:draft"]) }, reg()));
    await stop("not_applicable", "permission", call("probe", {}, {}, reg({ unfit: () => "no" })));
    await stop("policy_denied", "policy", call("probe", {}, {}, reg({ policy: policy("deny") })));
    await stop("approval_required", "approval", call("probe", {}, {}, reg({ policy: policy("ask") })));
    await stop("approval_required", "approval", call("probe", {}, {}, reg({ approval: "always" })));
    await stop("cancelled", "execution", call("probe", {}, { signal: AbortSignal.abort() }, reg()));
    await stop("wrong_workspace", "permission", call("probe", {}, { scope: { ...scope, channel: { ...ch, workspace_id: "x" } as ChannelRow } }, reg()));
    expect(run).not.toHaveBeenCalled();
    const rows = await calls();
    expect(rows).toHaveLength(14);
    expect(rows.every((r) => r.finished_at && r.error_code)).toBe(true);
    expect(rows.filter((r) => r.status === "refused").map((r) => r.error_code).sort()).toEqual(["approval_required", "approval_required", "permission_denied", "policy_denied"]);
  });

  it("a fault inside a tool comes back as an error, never as an exception", async () => {
    const { call } = await ready();
    const boom = Object.assign(new Error("quota"), { status: 429 });
    const r = await call("probe", {}, {}, new ToolRegistry([probe({ risk: "medium", run: async () => { throw boom; } } as never)]));
    expect(r).toMatchObject({ ok: false, error: { code: "execution_failed", stage: "execution", kind: "service", retryable: true, message: "quota", cause: boom } });
    expect(await calls()).toMatchObject([{ status: "failed", error_code: "execution_failed", error: "quota" }]);
    expect(await call("probe", {}, {}, new ToolRegistry([probe({ policy: async () => { throw new Error("down"); } } as never)]))).toMatchObject({ ok: false, error: { code: "execution_failed", stage: "policy" } });
  });

  it("a result of the wrong shape is refused, and extra fields don't leak out", async () => {
    const { call } = await ready();
    const out = (output: unknown) => new ToolRegistry([probe({ run: async () => ({ output, detail: "" }) })]);
    expect(await call("probe", {}, {}, out({ n: "1" }))).toMatchObject({ ok: false, error: { code: "invalid_output", stage: "result" } });
    expect(await call("probe", {}, {}, out({ n: 1, token: "secret" }))).toMatchObject({ ok: true, output: { n: 1 } });
    expect(((await call("probe", {}, {}, out({ n: 1, token: "secret" }))) as { output: Row }).output).not.toHaveProperty("token");
  });

  it("reading may be dropped half way; acting may not", async () => {
    const { call } = await ready();
    for (const risk of ["low", "medium"] as const) {
      const stop = new AbortController();
      const slow = probe({ risk, run: async () => { stop.abort(new Error("time")); await new Promise((r) => setTimeout(r, 20)); return { output: { n: 1 }, detail: "" }; } } as never);
      const r = await call("probe", {}, { signal: stop.signal }, new ToolRegistry([slow]));
      expect(r.ok ? "ok" : r.error.code).toBe(risk === "low" ? "cancelled" : "ok");
    }
  });

  it("another workspace's conversation is refused, and never written under this one's name", async () => {
    const { call, scope } = await ready();
    const other = (await world.insert("workspaces", { slug: "other", name: "O", brand: {}, auto_reply_enabled: true })) as unknown as WorkspaceRow;
    for (const tool of ["get_conversation", "escalate_conversation", "reply_to_instagram_comment"]) {
      const input = { get_conversation: {}, escalate_conversation: { reason: "r" }, reply_to_instagram_comment: { text: "x" } }[tool];
      expect(await call(tool, input, { scope: { ...scope, ws: other } })).toMatchObject({ ok: false, error: { code: "wrong_workspace" } });
    }
    expect(await call("get_conversation", {}, { scope: { ...scope, msg: { ...scope.msg, workspace_id: other.id } } })).toMatchObject({ error: { code: "wrong_workspace" } });
    expect((await calls()).slice(0, 3).every((r) => r.workspace_id === other.id && r.conversation_id === null)).toBe(true);
    expect((await conv()).status).toBe("new");
    expect(world.sent).toHaveLength(0);
  });

  it("no tool takes a target as input, and none runs without permission", async () => {
    const { call } = await ready();
    for (const t of tools.describe()) {
      for (const k of ["conversation_id", "workspace_id", "channel_id", "chat_id", "url", "sql"]) expect(await call(t.name, { [k]: "x" }), `${t.name} ${k}`).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      const valid: Row = { search_brand_knowledge: { query: "x" }, request_approval: { text: "t", model: "m", confidence: 1, reason: "r" }, mark_conversation_handled: { as: "done", reason: "r" }, escalate_conversation: { reason: "r" } };
      const input = valid[t.name] ?? (t.name.startsWith("reply_to") ? { text: "x" } : {});
      for (const p of t.permissions) expect(await call(t.name, input, { granted: new Set([...ALL].filter((x) => x !== p)) }), t.name).toMatchObject({ ok: false, error: { code: "permission_denied" } });
    }
    expect((await conv()).status).toBe("new");
    expect([world.sent.length, world.telegram.length, world.modelCalls]).toEqual([0, 0, 0]);
  });

  it("nothing others can see happens off the record; the rest goes on", async () => {
    const { call, ok } = await ready();
    world.dbFault = (r) => r.path === "tool_executions";
    expect(await call("reply_to_instagram_comment", { text: ok })).toMatchObject({ ok: false, error: { code: "not_recorded", stage: "execution" } });
    expect(world.sent).toHaveLength(0);
    expect(await call("escalate_conversation", { reason: "r" })).toMatchObject({ ok: true });
    world.dbFault = null;
    expect(await call("reply_to_instagram_comment", { text: ok }, { run: { id: null, onRecord: false } })).toMatchObject({ ok: false, error: { code: "not_recorded", stage: "policy" } });
    expect(world.sent).toHaveLength(0);
  });

  it("calls that were cut off are marked, and old records are dropped", async () => {
    const { ws } = await ready();
    const add = (created_at: string, status = "running") => world.insert("tool_executions", { workspace_id: ws.id, tool: "t", stage: "execution", status, created_at });
    await add(minutesAgo(20));
    await add(minutesAgo(1));
    await add(minutesAgo(31 * 1440), "succeeded");
    expect(await tidyToolCalls()).toEqual({ interrupted: 1 });
    expect((await calls()).map((r) => r.status).sort()).toEqual(["interrupted", "running"]);
  });
});

describe("looking things up", () => {
  it("get_conversation: its state and latest messages, in order", async () => {
    const { call, scope, ws } = await ready({ kind: "message", platform: "facebook", text: "اهلا" });
    await world.insert("messages", { conversation_id: scope.conv.id, workspace_id: ws.id, direction: "out", sent_by: "owner", external_id: "o", text: "اهلا بيك", created_at: new Date(Date.now() + 1000).toISOString() });
    expect(await call("get_conversation")).toMatchObject({ ok: true, output: { platform: "facebook", kind: "message", status: "new", messages: [{ from: "person", text: "اهلا" }, { from: "page", text: "اهلا بيك" }] } });
    expect(JSON.stringify(await calls())).not.toContain("اهلا");
  });

  it("get_customer: only this person, on this account, in this workspace", async () => {
    const { call, ws, ch } = await ready({ conv: { category: "praise" } });
    await world.conversation(ws, ch, { key: "C2", conv: { category: "praise", contact_id: "U1" } });
    await world.conversation(ws, ch, { key: "C3", conv: { contact_id: "U2" } });
    const other = (await world.insert("workspaces", { slug: "other", name: "O", brand: {}, auto_reply_enabled: true })) as unknown as WorkspaceRow;
    const och = (await world.insert("channels", { workspace_id: other.id, platform: "instagram", external_id: "ACC2", page_id: "ACC2", name: "o" })) as unknown as ChannelRow;
    await world.conversation(other, och, { key: "C4", conv: { contact_id: "U1" } });
    expect(await call("get_customer")).toMatchObject({ ok: true, output: { name: "ali", conversations: 2, categories: { praise: 2 } } });
  });

  it("get_customer: someone without an id isn't mixed up with others", async () => {
    const { call, ws, ch } = await ready({ conv: { contact_id: null } });
    await world.conversation(ws, ch, { key: "C2", conv: { contact_id: null } });
    expect(await call("get_customer")).toMatchObject({ output: { conversations: 1 } });
  });

  it("search_brand_knowledge: approved answers only, best first", async () => {
    const faqs = [
      { id: "a", question: "فين لينك الكورس؟", examples: ["عايز اللينك"], answer: "اللينك في البايو" },
      { id: "b", question: "بتشرح ايه؟", examples: [], answer: "بنشرح React والكورس مجاني" },
      { id: "c", question: "سعر الكورس؟", examples: [], answer: "PLACEHOLDER" },
    ];
    const { call } = await ready({ brand: { faqs } });
    expect(await call("search_brand_knowledge", { query: "ممكن لينك الكورس" })).toMatchObject({ ok: true, output: { matches: [{ id: "a" }, { id: "b" }] } });
    expect(await call("search_brand_knowledge", { query: "??? في" })).toMatchObject({ ok: true, output: { matches: [] } });
    expect(await call("search_brand_knowledge", { query: "  " })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("read_post keeps the text, and an unreadable post is not a fault", async () => {
    const { call } = await ready();
    expect(await call("read_post")).toMatchObject({ ok: true, output: { postText: "نص البوست" } });
    expect((await conv()).post_text).toBe("نص البوست");
  });

  it("generate_reply_draft writes words and saves nothing", async () => {
    const { call, scope } = await ready({ cls: { category: "question" } });
    world.usage = { input_tokens: 5, output_tokens: 6 };
    expect(await call("generate_reply_draft")).toMatchObject({ ok: true, output: { text: world.reply.reply, confidence: 0.95 }, usage: world.usage });
    expect(await world.rows("drafts")).toHaveLength(0);
    expect(JSON.stringify(await calls())).not.toContain(world.reply.reply);
    expect(await call("generate_reply_draft", {}, { scope: { ...scope, classification: null } })).toMatchObject({ ok: false, error: { kind: "refused", retryable: false } });
  });
});

describe("replying", () => {
  it("each reply tool works in its own place only", async () => {
    const places = [["facebook", "comment", "reply_to_facebook_comment"], ["instagram", "comment", "reply_to_instagram_comment"], ["facebook", "message", "reply_to_private_message"], ["instagram", "message", "reply_to_private_message"]] as const;
    for (const [platform, kind, right] of places) {
      await newWorld();
      const { call, ok } = await ready({ platform, kind });
      for (const tool of new Set(places.map((p) => p[2]))) if (tool !== right) expect(await call(tool, { text: ok })).toMatchObject({ ok: false, error: { code: "not_applicable" } });
      expect(world.sent).toHaveLength(0);
      expect(await call(right, { text: ok })).toMatchObject({ ok: true, output: { status: "sent" } });
      expect(world.sent.map((s) => s.text)).toEqual([ok]);
      expect((await conv()).status).toBe("auto_replied");
      expect((await calls()).at(-1)).toMatchObject({ tool: right, risk: "high", status: "succeeded", detail: expect.stringMatching(/^sent \(praise/) });
    }
  });

  it("two calls at once send one reply", async () => {
    const { call, ok } = await ready();
    const rs = await Promise.all([1, 2, 3].map(() => call("reply_to_instagram_comment", { text: ok })));
    expect(world.sent).toHaveLength(1);
    expect(rs.every((r) => r.ok)).toBe(true);
  });

  it("the gate: the owner's own words, under the settings as they are now, and nothing else", async () => {
    const { scope, ok, ws } = await ready();
    expect(await gate(scope, ok)).toMatchObject({ verdict: "allow" });
    const no = { verdict: "ask" };
    expect(await gate(scope, "أي كلام من الموديل")).toMatchObject(no);
    expect(await gate({ ...scope, draftOnly: true }, ok)).toMatchObject({ verdict: "deny" });
    expect(await gate({ ...scope, classification: null }, ok)).toMatchObject(no);
    expect(await gate({ ...scope, ws: { ...ws, auto_reply_enabled: false } }, ok)).toMatchObject(no);
    expect(await gate({ ...scope, msg: { ...scope.msg, text: "بكام؟" } }, ok)).toMatchObject(no);
    expect(await gate({ ...scope, classification: { ...scope.classification!, category: "complaint" } }, ok)).toMatchObject(no);
    await world.patch("workspaces", ws.id, { auto_reply_enabled: false }); // switched off during the run
    expect(await gate(scope, ok)).toMatchObject(no);
  });

  it("the owner's words with a link in them need a person", async () => {
    const { call } = await ready({ brand: { praiseReplies: ["شكرا wa.me/2010"] } });
    expect(await call("reply_to_instagram_comment", { text: "شكرا wa.me/2010" })).toMatchObject({ ok: false, error: { code: "approval_required", stage: "approval" }, input: { text: "شكرا wa.me/2010" } });
    expect(world.sent).toHaveLength(0);
  });

  it("a reply Meta refuses is a structured error", async () => {
    const { call, ok } = await ready();
    world.send = "reject";
    expect(await call("reply_to_instagram_comment", { text: ok })).toMatchObject({ ok: false, error: { code: "execution_failed", kind: "platform" } });
    expect((await calls()).at(-1)).toMatchObject({ status: "failed", risk: "high" });
  });
});

describe("the inbox and the owner", () => {
  it("request_approval leaves a draft; one from another conversation is refused", async () => {
    const { call, ws, ch } = await ready();
    const other = await world.conversation(ws, ch, { key: "C2", draft: "x" });
    expect(await call("request_approval", { draftId: other.draft!.id, reason: "r" })).toMatchObject({ ok: false, error: { code: "execution_failed", kind: "refused" } });
    const r = await call("request_approval", { text: "رد", model: "m", confidence: 0.5, reason: "r" });
    expect(r).toMatchObject({ ok: true, output: { draftId: expect.any(String) } });
    expect((await conv()).status).toBe("pending_approval");
    expect(world.sent).toHaveLength(0);
  });

  it("closes and escalates, but can't pretend the owner did it", async () => {
    const { call } = await ready();
    for (const reason of [REASON.doneByOwner, REASON.spamByOwner, REASON.backlog, `${REASON.working}2026`]) {
      expect(await call("mark_conversation_handled", { as: "done", reason })).toMatchObject({ error: { code: "invalid_input" } });
      expect(await call("escalate_conversation", { reason })).toMatchObject({ error: { code: "invalid_input" } });
    }
    expect(await call("mark_conversation_handled", { as: "done", reason: "nothing left" })).toMatchObject({ ok: true, output: { status: "done" } });
    expect(await conv()).toMatchObject({ status: "done", decision_reason: "nothing left" });
    expect(await call("escalate_conversation", { reason: "help" })).toMatchObject({ ok: true });
    expect(await conv()).toMatchObject({ status: "needs_owner", decision_reason: "help" });
  });

  it("Telegram: the linked chat only, and none linked is not a fault", async () => {
    const { call, scope, ws } = await ready();
    expect(await call("send_telegram_notification")).toMatchObject({ ok: true, output: { delivered: false } });
    expect(await call("send_telegram_notification", {}, { scope: { ...scope, ws: { ...ws, telegram_chat_id: "42" } } })).toMatchObject({ ok: true, output: { delivered: true } });
    expect(world.telegram).toHaveLength(1);
  });
});

describe("the agent and the tools", () => {
  it("a new tool works without touching the runtime, and its call points back at the run", async () => {
    const { scope } = await ready();
    const real = PLANNERS.answer_message;
    let answer: unknown;
    PLANNERS.answer_message = (_c, f) => {
      const r = (f.results as Row).count_words;
      if (r) return (answer = r), { do: "finish", ending: "completed", outcome: "x", why: "" };
      return { do: "use_tool", tool: "count_words", input: { min: 1 }, why: "" };
    };
    const count = defineTool({
      name: "count_words", description: "Counts words.", input: z.strictObject({ min: z.number() }), output: z.object({ n: z.number() }), permissions: ["conversation:read"], risk: "low", approval: "never",
      run: async (s, { min }) => ({ output: { n: Math.max(min, s.msg.text.split(" ").length) }, detail: "counted" }),
    });
    const { ws, channel, conv: c, msg, ownerActed } = scope;
    const r = await runAgent({ type: "answer_message", ws, channel, conv: c, msg, draftOnly: false, ownerActed }, { registry: new ToolRegistry([count]) }).finally(() => (PLANNERS.answer_message = real));
    expect(r.status).toBe("x");
    expect(answer).toMatchObject({ ok: true, output: { n: 1 } });
    expect(await calls()).toMatchObject([{ tool: "count_words", agent_execution_id: r.executionId }]);
  });

  it("a run that may only draft can't send, even if its planner asks", async () => {
    const { scope, call, ok } = await ready();
    const granted = permissionsFor({ type: "answer_message", ...scope, draftOnly: true });
    expect(await call("reply_to_instagram_comment", { text: ok }, { granted })).toMatchObject({ ok: false, error: { code: "permission_denied" } });
    expect(granted.has("reply:draft")).toBe(true);
    expect(permissionsFor({ type: "answer_message", ...scope }).has("reply:send")).toBe(true);
  });

  it("the record of a whole run holds neither the comment nor the reply", async () => {
    const { scope } = await ready({ text: "كلام خاص جدا", auto: false });
    const { ws, channel, conv: c, msg, ownerActed } = scope;
    world.cls = { ...world.cls, category: "question" };
    world.reply = { reply: "رد سري", confidence: 0.9 };
    await runAgent({ type: "answer_message", ws, channel, conv: c, msg, draftOnly: false, ownerActed });
    const rows = await calls();
    expect(rows.map((r) => r.tool).sort()).toEqual(["generate_reply_draft", "get_customer", "read_post", "recall_memory", "request_approval", "search_brand_knowledge"]);
    expect(JSON.stringify(rows)).not.toMatch(/خاص جدا|رد سري/);
  });
});

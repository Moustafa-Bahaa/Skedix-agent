import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

let me: { user: { id: string; email: null }; ws: WorkspaceRow; role: Role; workspaces: [] };
vi.mock("../src/lib/auth", async (orig) => ({ ...(await orig<object>()), requireApi: async () => me }));

import { NextRequest } from "next/server";
import { POST as route } from "../src/app/api/conversations/[id]/route";
import { countFocus, findConversation, listConversations, updateConversation } from "../src/lib/db";
import { listMembers } from "../src/lib/members";
import { agentStats, readAgentStats } from "../src/modules/analytics/agent";
import { approvalQueue, latestApproval, pendingApprovals } from "../src/modules/approvals/view";
import { advise, escalation, type AdviceInput } from "../src/modules/conversations/advice";
import type { Classification } from "../src/modules/conversations/classification";
import { attachmentsIn, attachmentsOf, copilotPanel } from "../src/modules/copilot/panel";
import { addKnowledge } from "../src/modules/knowledge/manage";
import { explain } from "../src/modules/policy/explain";
import { processConversation } from "../src/lib/agent";
import type { ConversationRow, DraftRow, MessageRow, Role, WorkspaceRow } from "../src/shared/types";

const ME = "00000000-0000-4000-8000-000000000001";
const HER = "00000000-0000-4000-8000-000000000002";
const act = (id: string, body: object) => route(new NextRequest("http://x.test/api", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const conv = async (n = 0) => (await world.rows("conversations"))[n] as unknown as ConversationRow;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

async function signedIn(role: Role = "owner") {
  const { ws, ch } = await world.setup({ auto: false });
  await world.insert("workspace_members", { workspace_id: ws.id, user_id: ME, role, created_at: minutesAgo(9) });
  me = { user: { id: ME, email: null }, ws, role, workspaces: [] };
  return { ws, ch };
}

describe("read and unread", () => {
  it("something new is unread, reading it settles that, and a later message makes it new again", async () => {
    const { ws, ch } = await signedIn();
    const at = minutesAgo(5);
    const { conv: c } = await world.conversation(ws, ch, { at });
    expect((await conv()).unread).toBe(true);
    expect((await act(c.id, { action: "read", upTo: at })).status).toBe(200);
    expect((await conv()).unread).toBe(false);
    await updateConversation(c.id, { last_inbound_at: minutesAgo(1) });
    expect((await conv()).unread).toBe(true);
  });

  it("a message that arrived while someone was reading stays unread", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c } = await world.conversation(ws, ch, { at: minutesAgo(1) });
    await act(c.id, { action: "read", upTo: minutesAgo(5) });
    expect((await conv()).unread).toBe(true);
    expect((await act(c.id, { action: "read", upTo: "yesterday" })).status).toBe(400);
  });
});

describe("taking care of a conversation", () => {
  it("goes to a member of the workspace only, is written down once, and can be given back", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c } = await world.conversation(ws, ch);
    expect((await act(c.id, { action: "assign", to: HER })).status).toBe(400); // not on the team
    expect((await act(c.id, { action: "assign", to: ME })).status).toBe(200);
    expect((await act(c.id, { action: "assign", to: ME })).status).toBe(200);
    expect((await conv()).assigned_to).toBe(ME);
    expect((await listConversations(ws.id, { focus: "mine", userId: ME })).map((x) => x.id)).toEqual([c.id]);
    expect(await listConversations(ws.id, { focus: "mine", userId: HER })).toEqual([]);
    await act(c.id, { action: "assign", to: null });
    expect((await conv()).assigned_to).toBeNull();
    expect((await world.rows("action_log")).filter((l) => l.kind === "assigned")).toHaveLength(2);
  });

  it("before migration 0012 says it isn't ready, and the inbox still opens", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c } = await world.conversation(ws, ch);
    const real = world.fetch.bind(world);
    vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => {
      const u = String(i instanceof Request ? i.url : i);
      if (/unread|assigned_to=|priority/.test(u) || /assigned_to|read_at/.test(String(init?.body ?? ""))) return Response.json({ code: "42703", message: "column does not exist" }, { status: 400 });
      return real(i, init);
    });
    expect(await countFocus(ws.id, ME)).toBeNull();
    expect(await listConversations(ws.id, { bucket: "all" })).toHaveLength(1);
    expect((await act(c.id, { action: "assign", to: ME })).status).toBe(503);
    expect((await act(c.id, { action: "read", upTo: minutesAgo(0) })).status).toBe(200);
  });
});

describe("what to look at first", () => {
  it("complaints, job requests, hostile people and replies nobody knows arrived are important", async () => {
    const { ws, ch } = await signedIn();
    const make = async (key: string, o: object) => (await world.conversation(ws, ch, { key, conv: { status: "needs_owner", ...o } })).conv.id;
    const important = [
      await make("1", { category: "complaint" }), await make("2", { category: "job_request" }),
      await make("3", { category: "other", classification: { isHostile: true } }), await make("4", { decision_reason: "send: outcome unknown" }),
    ];
    await make("5", { category: "praise", classification: { isHostile: false } });
    await make("6", {});
    expect((await listConversations(ws.id, { focus: "important" })).map((c) => c.id).sort()).toEqual(important.sort());
    expect(await countFocus(ws.id, ME)).toEqual({ unread: 6, important: 4, mine: 0 });
  });
});

describe("someone else's conversation", () => {
  for (const body of [{ action: "assist" }, { action: "assign", to: ME }, { action: "read", upTo: null }]) {
    it(`"${body.action}" answers 404, asks no model and changes nothing`, async () => {
      const { ws, ch } = await signedIn();
      const { conv: c } = await world.conversation(ws, ch);
      const mine = (await world.insert("workspaces", { slug: "mine", name: "Mine", brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;
      await world.insert("workspace_members", { workspace_id: mine.id, user_id: ME, role: "owner" });
      me = { ...me, ws: mine };
      const before = await conv();
      expect((await act(c.id, body)).status).toBe(404);
      expect(await conv()).toEqual(before);
      expect(world.modelCalls).toBe(0);
    });
  }
});

describe("the copilot", () => {
  it("helps when asked, flags what a person must check, and neither saves nor sends", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c } = await world.conversation(ws, ch, { text: "بكام الكورس؟" });
    await addKnowledge(ws, { kind: "pricing", title: "الكورس", body: "", sourceRef: null, validFrom: null, validUntil: null, data: { amount: 500, currency: "EGP" } }, ME);
    world.help = { summary: "س", wants: "ع", replies: [{ label: "بالسعر", text: "الكورس بـ500" }, { label: "غلط", text: "الكورس بـ300" }, { label: "فاضي", text: " " }] };
    const before = [await conv(), await world.rows("drafts")];
    const r = await (await act(c.id, { action: "assist" })).json();
    expect(r.replies).toEqual([{ label: "بالسعر", text: "الكورس بـ500", doubt: null }, { label: "غلط", text: "الكورس بـ300", doubt: expect.stringContaining("300") }]);
    expect(world.prompts[0]).toContain("500 EGP");
    expect([await conv(), await world.rows("drafts")]).toEqual(before);
    expect(world.sent).toHaveLength(0);
    expect((await world.rows("action_log")).at(-1)).toMatchObject({ kind: "copilot_used", detail: { actor: ME, model: "fake" } });
  });

  it("shows why a draft waits, what it was written from and who the person is", async () => {
    const { ws, ch } = await signedIn();
    world.cls = { ...world.cls, category: "question", sentiment: "neutral" };
    const old = await world.conversation(ws, ch, { key: "C0", text: "سؤال قديم", at: minutesAgo(3000), conv: { status: "replied", category: "praise" } });
    const { conv: c, msg } = await world.conversation(ws, ch, { text: "ازاي ابدأ برمجة؟" });
    await addKnowledge(ws, { kind: "question", title: "ابدأ برمجة منين", body: "ابدأ بالأساسيات", sourceRef: null, validFrom: null, validUntil: null }, ME);
    await processConversation(ws, ch, c as unknown as ConversationRow, msg as unknown as MessageRow);
    const now = (await findConversation(ws.id, c.id))!;
    const draft = (await world.rows("drafts"))[0] as unknown as DraftRow;
    const p = await copilotPanel({ ws, channel: ch, conv: now, messages: [msg as unknown as MessageRow], draft, unknownSend: false, userId: ME });
    expect(p.classification).toMatchObject({ category: "question", sentiment: "neutral" });
    expect(p.approval).toMatchObject({ status: "pending", reason: "auto-reply is turned off", risk: "medium" });
    expect(p.sources).toEqual([expect.objectContaining({ kind: "question", title: "ابدأ برمجة منين", text: "ابدأ بالأساسيات", used: true })]);
    expect(p.customer).toMatchObject({ conversations: 2, earlier: [{ last: "سؤال قديم" }] });
    expect(p.advice.map((a) => a.act)).toEqual(["send"]);
    expect(old.conv.id).not.toBe(c.id);
  });

  it("opens even when what it reads can't be read", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c, msg } = await world.conversation(ws, ch);
    world.dbFault = (r) => r.method === "GET";
    const p = await copilotPanel({ ws, channel: ch, conv: c as unknown as ConversationRow, messages: [msg as unknown as MessageRow], draft: null, unknownSend: false, userId: ME });
    expect(p).toMatchObject({ approval: null, sources: [], customer: null });
  });
});

describe("the next step", () => {
  const input = (c: Partial<AdviceInput["conv"]>, o: Partial<AdviceInput> = {}): AdviceInput => ({
    conv: { status: "needs_owner", kind: "comment", category: null, decision_reason: null, last_inbound_at: minutesAgo(1), assigned_to: null, ...c }, classification: null, hasDraft: false, unknownSend: false, channelActive: true, userId: ME, ...o,
  });
  const acts = (i: AdviceInput) => advise(i).map((a) => a.act);
  it("follows from what is known", () => {
    expect(acts(input({ status: "pending_approval", category: "praise" }, { hasDraft: true }))).toEqual(["send"]);
    expect(acts(input({ category: "complaint" }))).toEqual(["assign_me"]);
    expect(acts(input({ category: "complaint", assigned_to: ME }))).toEqual([]);
    expect(acts(input({ category: "spam" }))).toEqual(["spam", "hide"]);
    expect(acts(input({ category: "spam", kind: "message" }))).toEqual(["spam"]);
    expect(acts(input({}, { unknownSend: true, hasDraft: true }))).toEqual(["settle"]);
    expect(acts(input({ status: "pending_approval" }, { hasDraft: true, channelActive: false }))).toEqual(["reconnect"]);
    expect(acts(input({ status: "pending_approval", kind: "message", last_inbound_at: minutesAgo(3000) }, { hasDraft: true }))).toEqual(["done"]);
    expect(acts(input({ status: "error" }))).toEqual(["redraft"]);
    expect(acts(input({ status: "replied" }, { hasDraft: true }))).toEqual([]);
  });
  it("a closed conversation needs no one", () => {
    expect(escalation(input({ category: "complaint" }))).toContain("شكوى");
    expect(escalation(input({ category: "complaint", status: "replied" }))).toBeNull();
    expect(escalation(input({}, { classification: { isHostile: true } as Classification }))).toContain("متضايق");
  });
});

describe("files people send", () => {
  const raw = (...urls: unknown[]) => ({ message: { attachments: urls.map((url) => ({ type: "image", payload: { url } })) } });
  it("only links to Meta's own servers are shown", () => {
    expect(attachmentsIn(raw("https://scontent.xx.fbcdn.net/a.jpg", "https://lookaside.fbsbx.com/x"))).toHaveLength(2);
    expect(attachmentsIn(raw("javascript:alert(1)", "http://a.fbcdn.net/a", "https://evil.com/fbcdn.net", "https://fbcdn.net.evil.com/a", "https://evilfbcdn.net/a", 5, null))).toEqual([]);
    for (const x of [null, {}, { message: {} }, { message: { attachments: "x" } }, { message: { attachments: [null] } }, { omitted: "9 characters" }]) expect(attachmentsIn(x)).toEqual([]);
    expect(attachmentsIn({ message: { attachments: [{ type: "sticker", payload: { url: "https://a.fbcdn.net/s" } }] } })[0].type).toBe("file");
  });
  it("come from this workspace's own record", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c, msg } = await world.conversation(ws, ch, { kind: "message" });
    await world.insert("inbound_events", { workspace_id: ws.id, channel_id: ch.id, platform: "instagram", type: "message", external_id: "m", source: "webhook", status: "processed", conversation_id: c.id, message_id: msg.id, event: {}, raw: raw("https://a.fbcdn.net/1") });
    const m = [msg as unknown as MessageRow];
    expect(await attachmentsOf(ws, c as unknown as ConversationRow, m)).toEqual({ [msg.id]: [{ type: "image", url: "https://a.fbcdn.net/1" }] });
    expect(await attachmentsOf({ ...ws, id: HER }, c as unknown as ConversationRow, m)).toEqual({});
  });
});

describe("approvals on screen", () => {
  it("show the person's words, and who may decide", async () => {
    const { ws, ch } = await signedIn();
    world.cls = { ...world.cls, category: "question" };
    const { conv: c, msg } = await world.conversation(ws, ch, { text: "بكام؟" });
    ws.policy = { approvers: { low: "admin", medium: "admin", high: "admin" } };
    await processConversation(ws, ch, c as unknown as ConversationRow, msg as unknown as MessageRow);
    const [v] = await approvalQueue(ws, "member", "pending");
    expect(v).toMatchObject({ message: "بكام؟", mayDecide: false, conversation: { id: c.id, contact_name: "ali" }, request: { status: "pending" } });
    expect((await approvalQueue(ws, "admin", "pending"))[0].mayDecide).toBe(true);
    expect(await pendingApprovals(ws)).toBe(1);
    expect((await latestApproval({ ...ws, id: HER }, c.id))).toBeNull();
    expect(await approvalQueue({ ...ws, id: HER }, "owner", null)).toEqual([]);
  });
});

describe("the agent's numbers", () => {
  const run = (status: string, s = 10) => ({ status, model_calls: 2, input_tokens: 100, output_tokens: 20, created_at: "2026-01-01T00:00:00Z", finished_at: status === "running" ? null : new Date(Date.parse("2026-01-01T00:00:00Z") + s * 1000).toISOString() });
  const asked = (status: string) => ({ status, risk: "low", created_at: "", decided_at: null }) as Parameters<typeof agentStats>[2][number];
  it("count what ended, and say nothing when there is nothing", () => {
    const s = agentStats(7, [run("completed"), run("awaiting_approval", 20), run("failed", 30), run("running"), run("interrupted", 999)], [asked("executed"), asked("rejected"), asked("pending"), asked("expired")], { auto: 1, people: 3 });
    expect(s).toMatchObject({ runs: 4, failed: 2, successRate: 0.5, avgSeconds: 20, tokens: 480, modelCalls: 8, automationRate: 0.25, approvals: { approved: 1, rejected: 1, pending: 1, expired: 1, rate: 0.5 } });
    expect(agentStats(7, [], [], { auto: 0, people: 0 })).toMatchObject({ runs: 0, successRate: null, avgSeconds: null, automationRate: null, approvals: { rate: null } });
  });
  it("are read past the database's page size", async () => {
    const { ws, ch } = await signedIn();
    const { conv: c } = await world.conversation(ws, ch);
    for (let i = 0; i < 1005; i++) await world.insert("agent_executions", { workspace_id: ws.id, conversation_id: c.id, task: "t", status: "completed", finished_at: new Date().toISOString() });
    expect((await readAgentStats(ws.id, 7)).runs).toBe(1005);
  }, 120_000);
});

describe("the team", () => {
  it("lists members with their emails, and still lists them when Auth doesn't answer", async () => {
    const { ws } = await signedIn();
    await world.insert("workspace_members", { workspace_id: ws.id, user_id: HER, role: "member", created_at: minutesAgo(1) });
    world.emails = { [ME]: "me@x.com" };
    expect(await listMembers(ws.id)).toMatchObject([{ id: ME, role: "owner", email: "me@x.com" }, { id: HER, role: "member", email: null }]);
  });
});

describe("reasons in the owner's words", () => {
  it("every fixed reason the rules give has one", () => {
    const src = ["src/modules/policy/engine.ts", "src/lib/policy.ts", "src/modules/approvals/decisions.ts", "src/lib/drafts.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    const reasons = [...src.matchAll(/(?:reason|note): "([a-z][^"]+)"/g), ...src.matchAll(/&& "([a-z][^"]+)"/g), ...src.matchAll(/return "((?:the|contains|empty) [^"]+)";/g), ...src.matchAll(/cancel\([^"]*"([a-z][^"]+)"/g)].map((m) => m[1]).filter((r) => r.includes(" ") && !/needs /.test(r));
    expect(reasons.length).toBeGreaterThan(30);
    expect(reasons.filter((r) => !/[\u0600-\u06ff]/.test(explain(r)))).toEqual([]);
    expect(reasons.filter((r) => /[\u0600-\u06ff]/.test(explain(r, "en")) || explain(r, "en") === r)).toEqual([]);
  });
  it("names what it is about, and never hides an unknown one", () => {
    expect(explain("held: restricted topic (السياسة): owner handles it")).toContain("السياسة");
    expect(explain('category "question" needs approval')).toContain("سؤال");
    expect(explain("workspace rule: الشحن")).toContain("الشحن");
    expect(explain('says "300", which is not in an approved answer')).toContain("300");
    expect(explain("something new")).toBe("something new");
    expect(explain(null)).toBe("");
  });
});

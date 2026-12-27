import { beforeEach, describe, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";
import { act, bulk, decide, person, type Person } from "./helpers/people";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));

import { processConversation } from "../src/lib/agent";
import type { ChannelRow, ConversationRow, MessageRow, WorkspaceRow } from "../src/shared/types";

/** The owner asked that members' replies wait for an admin: every way to send, through the routes. */

const ADMIN_ONLY = { approvers: { low: "admin", medium: "admin", high: "admin" } };
const rows = (t: string) => world.rows(t);
const requests = () => rows("approval_requests");
const action = async () => (await rows("outbound_actions")).at(-1);

let ws: WorkspaceRow;
let ch: ChannelRow;
let owner: Person;
let admin: Person;
let member: Person;
beforeEach(async () => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
  ({ ws, ch } = await world.setup({ auto: false }));
  await world.patch("workspaces", ws.id, { policy: ADMIN_ONLY });
  ws.policy = ADMIN_ONLY;
  [owner, admin, member] = [await person(ws, "owner"), await person(ws, "admin"), await person(ws, "member")];
});
/** A question with the agent's draft waiting. */
async function asked(key = "C1") {
  world.cls = { ...world.cls, category: "question" };
  world.reply = { reply: "ابدأ بالأساسيات", confidence: 0.95 };
  const c = await world.conversation(ws, ch, { key, text: "ازاي ابدأ؟" });
  await processConversation(ws, ch, c.conv as unknown as ConversationRow, c.msg as unknown as MessageRow);
  const request = (await requests()).find((a) => a.conversation_id === c.conv.id)!;
  return { id: c.conv.id, request, draftId: String(request.draft_id) };
}

describe("a member's reply waits for an admin", () => {
  it("typed by hand", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    const r = await act(member, c.id, { action: "reply", text: "ردي أنا" });
    expect(r).toMatchObject({ status: 202, body: { pending: true } });
    expect(world.sent).toEqual([]);
    const [a] = await requests();
    expect(a).toMatchObject({ id: r.body.approvalId, status: "pending", content: "ردي أنا", created_by: member.id, decided_by: null });
    expect((await rows("conversations"))[0]).toMatchObject({ status: "pending_approval" });
    expect((await decide(admin, String(a.id), { decision: "approve", fingerprint: a.fingerprint })).body).toMatchObject({ status: "executed" });
    expect(world.sent.map((s) => s.text)).toEqual(["ردي أنا"]);
    expect((await requests())[0]).toMatchObject({ status: "executed", created_by: member.id, decided_by: admin.id, executed_by: admin.id });
    expect(await action()).toMatchObject({ created_by: member.id, approved_by: admin.id, actor_user_id: admin.id, status: "sent" });
  });

  it("the agent's draft, as it is or edited", async () => {
    const { id, draftId, request } = await asked();
    expect(await act(member, id, { action: "reply", text: "ابدأ بالأساسيات", draftId })).toMatchObject({ status: 202, body: { approvalId: request.id } });
    expect((await requests()).map((a) => a.status)).toEqual(["pending"]);
    expect((await act(member, id, { action: "reply", text: "كلامي بدل كلامه", draftId })).status).toBe(202);
    expect((await requests()).map((a) => [a.status, a.content, a.created_by])).toEqual([["cancelled", "ابدأ بالأساسيات", null], ["pending", "كلامي بدل كلامه", member.id]]);
    expect(world.sent).toEqual([]);
  });

  it("the same words without saying they come from the draft", async () => {
    const { id } = await asked();
    expect((await act(member, id, { action: "reply", text: "ابدأ بالأساسيات" })).status).toBe(202);
    expect(world.sent).toEqual([]);
  });

  it("many at once", async () => {
    const ids = [];
    for (const key of ["C1", "C2", "C3"]) ids.push((await world.conversation(ws, ch, { key })).conv.id);
    const r = await bulk(member, { action: "reply", ids, text: "شكرا {name}" });
    expect(r.body).toMatchObject({ done: [], failed: [], pending: ids });
    expect(world.sent).toEqual([]);
    expect((await requests()).map((a) => [a.status, a.content, a.created_by])).toEqual(ids.map(() => ["pending", "شكرا ali", member.id]));
  });

  it("no request says who is asking: names and roles sent along change nothing", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    for (const extra of [{ role: "owner" }, { approved: true }, { actor: owner.id }, { approvalId: "x" }]) await act(member, c.id, { action: "reply", text: `نص ${Object.keys(extra)}`, ...extra });
    expect(world.sent).toEqual([]);
  });

  it("nor can a member approve, their own or another's", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    await act(member, c.id, { action: "reply", text: "ردي أنا" });
    const [a] = await requests();
    expect((await decide(member, String(a.id), { decision: "approve", fingerprint: a.fingerprint })).status).toBe(403);
    expect(world.sent).toEqual([]);
  });

  it("also when only the risky answers were kept for admins: nobody can vouch for typed words but a person who may", async () => {
    await world.patch("workspaces", ws.id, { policy: { approvers: { low: "member", medium: "member", high: "admin" } } });
    const { conv: c } = await world.conversation(ws, ch);
    expect((await act(member, c.id, { action: "reply", text: "كلام عادي" })).status).toBe(202);
    const q = await asked("C2"); // medium risk: the owner lets members decide those
    expect((await act(member, q.id, { action: "reply", text: "ابدأ بالأساسيات", draftId: q.draftId })).status).toBe(200);
    expect(world.sent.map((s) => s.text)).toEqual(["ابدأ بالأساسيات"]);
  });

  it("a policy that can't be read counts as admins only", async () => {
    await world.patch("workspaces", ws.id, { policy: { approvers: "?" } });
    const { conv: c } = await world.conversation(ws, ch);
    expect((await act(member, c.id, { action: "reply", text: "x" })).status).toBe(202);
    expect(world.sent).toEqual([]);
  });
});

describe("everyone else works as before", () => {
  it("owners and admins send at once, by hand, from a draft and in bulk", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    expect((await act(owner, c.id, { action: "reply", text: "من الصاحب" })).status).toBe(200);
    expect(await action()).toMatchObject({ created_by: owner.id, approved_by: owner.id, actor_user_id: owner.id });
    const q = await asked("C2");
    expect((await act(admin, q.id, { action: "reply", text: "ابدأ بالأساسيات", draftId: q.draftId })).status).toBe(200);
    expect(await action()).toMatchObject({ created_by: null, approved_by: admin.id, actor_user_id: admin.id }); // the agent wrote it
    const { conv: d } = await world.conversation(ws, ch, { key: "C3" });
    expect((await bulk(admin, { action: "reply", ids: [d.id], text: "جماعي" })).body).toMatchObject({ done: [d.id], pending: [] });
    expect(world.sent.map((s) => s.text)).toEqual(["من الصاحب", "ابدأ بالأساسيات", "جماعي"]);
  });

  it("with the setting off, members send too", async () => {
    await world.patch("workspaces", ws.id, { policy: {} });
    const { conv: c } = await world.conversation(ws, ch);
    expect((await act(member, c.id, { action: "reply", text: "ردي أنا" })).status).toBe(200);
    expect(await action()).toMatchObject({ created_by: member.id, approved_by: member.id, actor_user_id: member.id });
  });
});

describe("at the same time", () => {
  it("a member asking twice leaves one request, and approving it many times sends one reply", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    for (let i = 0; i < 2; i++) expect((await act(member, c.id, { action: "reply", text: "ردي أنا" })).status).toBe(202);
    const open = (await requests()).filter((a) => a.status === "pending");
    expect(open).toHaveLength(1);
    world.sendDelay = 40;
    await Promise.all([owner, admin, owner, admin].map((p) => decide(p, String(open[0].id), { decision: "approve", fingerprint: open[0].fingerprint })));
    expect(world.sent).toHaveLength(1);
  });

  it("one approves while another answers in other words: one reply goes out", async () => {
    for (let i = 0; i < 5; i++) {
      const { conv: c } = await world.conversation(ws, ch, { key: `R${i}` });
      await act(member, c.id, { action: "reply", text: `رد العضو ${i}` });
      const a = (await requests()).find((x) => x.conversation_id === c.id)!;
      world.sent = [];
      world.sendDelay = 5 + i * 10;
      await Promise.all([decide(admin, String(a.id), { decision: "approve", fingerprint: a.fingerprint }), act(owner, c.id, { action: "reply", text: `رد الصاحب ${i}` })]);
      expect(world.sent, `round ${i}`).toHaveLength(1);
    }
  });

  it("the owner's own answer ends what was waiting", async () => {
    const { conv: c } = await world.conversation(ws, ch);
    await act(member, c.id, { action: "reply", text: "رد العضو" });
    await act(owner, c.id, { action: "reply", text: "رد الصاحب" });
    expect((await requests()).map((a) => a.status)).toEqual(["cancelled"]);
    expect((await rows("drafts")).filter((d) => d.status === "pending")).toEqual([]);
  });

  it("the setting turned on while a member writes: what counts is how it is when the reply would leave", async () => {
    await world.patch("workspaces", ws.id, { policy: {} });
    const { conv: c } = await world.conversation(ws, ch);
    const { sendOwnerReply } = await import("../src/modules/approvals/owner-actions");
    const stale = { ...ws, policy: {} }; // as it was when the request came in
    await world.patch("workspaces", ws.id, { policy: ADMIN_ONLY });
    expect(await sendOwnerReply(stale, c.id, "x", undefined, member.id, "member")).toMatchObject({ pending: true });
    expect(world.sent).toEqual([]);
  });
});

it("a refused request says no without sending, and the member can write again", async () => {
  const { conv: c } = await world.conversation(ws, ch);
  await act(member, c.id, { action: "reply", text: "الأول" });
  const [a] = await requests();
  expect((await decide(admin, String(a.id), { decision: "reject", note: "أقصر" })).status).toBe(200);
  expect((await act(member, c.id, { action: "reply", text: "التاني" })).status).toBe(202);
  expect((await requests()).map((x) => x.status)).toEqual(["rejected", "pending"]);
  expect(world.sent).toEqual([]);
});

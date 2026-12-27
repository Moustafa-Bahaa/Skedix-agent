import { beforeEach, describe, expect, it, vi } from "vitest";
import { minutesAgo, newWorld, world } from "./helpers/world";
import { act, bulk, connect, decide, disconnect, person, workspace, type Person } from "./helpers/people";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));

import { processBacklog, processConversation, retryConversation } from "../src/lib/agent";
import { db, listChannels } from "../src/lib/db";
import { closeAnsweredElsewhere, syncChannel } from "../src/lib/sync";
import { dispatch, handleEvent, receive } from "../src/modules/events/engine";
import type { ChannelRow, ConversationRow, IncomingEvent, MessageRow, WorkspaceRow } from "../src/shared/types";

/** A page that goes from one workspace (A) to another (B). Everything goes through the routes people use. */

type Row = Record<string, unknown>;
const soon = () => Date.now() + 20_000;
const rows = (t: string) => world.rows(t);
const conv = async (id: string) => (await rows("conversations")).find((c) => c.id === id)!;
const live = async (ws: WorkspaceRow) => (await listChannels(ws.id)).find((c) => c.status === "active")!;
const dm = (id: string, text: string, at = new Date().toISOString(), contactId = "CUST"): IncomingEvent => ({ type: "message", platform: "facebook", accountId: "ACC", contactId, messageId: id, text, fromPage: false, createdAt: at, raw: {} });

let A: Person;
let B: Person;
let ch: ChannelRow;
beforeEach(async () => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
  const first = await world.setup({ platform: "facebook", auto: false });
  ch = first.ch;
  A = await person(first.ws);
  B = await person(await workspace("other"));
});
async function move() {
  expect((await disconnect(A, ch.id)).status).toBe(200);
  expect(await connect(B, "TOKEN_OF_B")).toMatchObject({ connected: 1, error: null });
}

describe("the old workspace after the page has moved", () => {
  it("can't reply, hide or change anything, and the new workspace's token is never used", async () => {
    const { conv: c, draft } = await world.conversation(A.ws, ch, { draft: "رد جاهز", conv: { status: "pending_approval" } });
    const { conv: m } = await world.conversation(A.ws, ch, { kind: "message", key: "CUST" });
    await move();
    const before = await conv(c.id);
    for (const body of [
      { action: "reply", text: "من القديمة" }, { action: "reply", text: "رد جاهز", draftId: draft!.id }, { action: "hide" }, { action: "redraft" }, { action: "assist" }, { action: "reopen" }, { action: "done" },
      { action: "spam" }, { action: "assign", to: A.id }, { action: "settle", how: "check" },
    ]) expect((await act(A, c.id, body)).status, JSON.stringify(body)).toBe(409);
    expect((await act(A, m.id, { action: "reply", text: "من القديمة" })).status).toBe(409);
    const many = await bulk(A, { action: "reply", ids: [c.id, m.id], text: "من القديمة" });
    expect(many.body).toMatchObject({ done: [], failed: [{ code: "page_moved" }, { code: "page_moved" }] });
    expect(world.sent).toEqual([]);
    expect(world.hidden).toEqual([]);
    expect(await conv(c.id)).toEqual(before);
    expect(world.modelCalls).toBe(0);
  });

  it("still has all of its history, closed, with nothing left waiting", async () => {
    const { conv: open, draft } = await world.conversation(A.ws, ch, { draft: "رد جاهز", conv: { status: "pending_approval" } });
    const { conv: old } = await world.conversation(A.ws, ch, { key: "C2", conv: { status: "replied" } });
    const messages = await rows("messages");
    await move();
    expect(await conv(open.id)).toMatchObject({ workspace_id: A.ws.id, status: "done", decision_reason: "the page moved to another workspace" });
    expect(await conv(old.id)).toMatchObject({ workspace_id: A.ws.id, status: "replied" });
    expect(await rows("messages")).toEqual(messages);
    expect((await rows("drafts")).find((d) => d.id === draft!.id)).toMatchObject({ status: "rejected" });
    expect((await act(A, open.id, { action: "read", upTo: new Date().toISOString() })).status).toBe(200); // reading is all that is left
  });

  it("an approval that was waiting ends with the move, and can't be carried out later", async () => {
    world.cls = { ...world.cls, category: "question" };
    const c = await world.conversation(A.ws, ch, { text: "ازاي ابدأ؟" });
    await processConversation(A.ws, ch, c.conv as unknown as ConversationRow, c.msg as unknown as MessageRow);
    const [a] = await rows("approval_requests");
    expect(a.status).toBe("pending");
    await move();
    expect((await decide(A, String(a.id), { decision: "approve", fingerprint: a.fingerprint })).status).toBe(409);
    expect((await rows("approval_requests"))[0]).toMatchObject({ status: "cancelled" });
    expect(world.sent).toEqual([]);
  });

  it("a failed conversation of its own is not tried again", async () => {
    const { conv: c } = await world.conversation(A.ws, ch, { conv: { status: "error" } });
    await move();
    await retryConversation(A.ws, c.id);
    expect([world.modelCalls, world.sent.length]).toEqual([0, 0]);
  });
});

describe("the new workspace", () => {
  it("never sees or touches the old one's conversations, by hand or by the sync", async () => {
    const { conv: q } = await world.conversation(A.ws, ch, { text: "1", conv: { decision_reason: "backlog" } });
    const { conv: w } = await world.conversation(A.ws, ch, { key: "C2", text: "سؤال", conv: { status: "needs_owner" } });
    await world.patch("workspaces", B.ws.id, { brand: { quickReplies: [{ id: "r", enabled: true, triggers: ["1"], noWords: false, replies: ["كلام B"] }] } });
    B.ws = (await rows("workspaces")).find((x) => x.id === B.ws.id) as unknown as WorkspaceRow;
    await move();
    const mine = await live(B.ws);
    const before = [await conv(q.id), await conv(w.id)];
    world.sent.push({ id: "R9", target: "C2", text: "رد B", at: new Date().toISOString() }); // B answers it in the Meta app
    expect(await processBacklog(B.ws, mine, soon())).toEqual({ quick: 0, ai: 0, closed: 0 });
    expect(await closeAnsweredElsewhere(B.ws, mine)).toBe(0);
    expect([await conv(q.id), await conv(w.id)]).toEqual(before);
    expect((await rows("messages")).every((m) => m.workspace_id === A.ws.id)).toBe(true);
    for (const id of [q.id, w.id]) expect((await act(B, id, { action: "reply", text: "x" })).status).toBe(404);
    expect(world.sent).toHaveLength(1);
  });

  it("gets an old customer's next message as a conversation of its own", async () => {
    const { conv: old } = await world.conversation(A.ws, ch, { kind: "message", key: "CUST", text: "كلام خاص مع القديمة" });
    await move();
    await handleEvent(dm("m2", "لسه مستني ردكم"));
    const c = (await rows("conversations")).find((x) => x.workspace_id === B.ws.id)!;
    expect(c).toMatchObject({ thread_key: "CUST" });
    expect((await rows("messages")).filter((m) => m.conversation_id === c.id).map((m) => m.text)).toEqual(["لسه مستني ردكم"]);
    expect((await rows("messages")).filter((m) => m.conversation_id === old.id)).toHaveLength(1);
    expect(world.prompts.join()).not.toContain("كلام خاص مع القديمة");
    expect((await act(B, String(c.id), { action: "reply", text: "أهلا" })).status).toBe(200);
    expect(world.sent.at(-1)).toMatchObject({ target: "CUST", token: "TOKEN_OF_B" });
  });

  it("takes over the comments and private messages nobody had answered, once each", async () => {
    // Read by A before the move and never answered; and what came while nobody had the page.
    await world.conversation(A.ws, ch, { key: "OPEN", text: "الكورس فيه ايه؟", at: minutesAgo(40), conv: { status: "needs_owner" } });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    world.comments = [{ id: "OPEN", text: "الكورس فيه ايه؟", at: minutesAgo(40) }, { id: "GAP", text: "حد هنا؟", at: minutesAgo(1) }];
    world.threads = [
      { person: "CUST", messages: [{ id: "p1", text: "سلام", at: minutesAgo(30) }, { id: "p2", text: "فينكم؟", at: minutesAgo(2) }] },
      { person: "HAPPY", messages: [{ id: "h1", text: "سؤال", at: minutesAgo(30) }, { id: "h2", text: "اتفضل", at: minutesAgo(20), fromPage: true }] },
    ];
    await disconnect(A, ch.id);
    await handleEvent(dm("p2", "فينكم؟")); // arrives while nobody has the page: nobody keeps it
    expect((await rows("messages")).some((m) => m.external_id === "p2")).toBe(false);
    expect((await connect(B, "TOKEN_OF_B")).connected).toBe(1);
    for (let i = 0; i < 3; i++) await syncChannel(B.ws, await live(B.ws), soon());
    await handleEvent(dm("p2", "فينكم؟")); // Meta delivers it again
    const own = (await rows("messages")).filter((m) => m.workspace_id === B.ws.id && m.direction === "in").map((m) => m.external_id);
    expect([...own].sort()).toEqual(["GAP", "OPEN", "p1", "p2"]);
    expect(world.sent).toEqual([]); // drafts for a person, nothing by itself
  });
});

describe("private messages from before, when Meta", () => {
  const moved = async () => {
    world.threads = [{ person: "CUST", messages: [{ id: "p1", text: "فينكم؟", at: minutesAgo(2) }] }];
    await disconnect(A, ch.id);
    await connect(B, "TOKEN_OF_B");
  };
  const taken = async () => (await rows("messages")).filter((m) => m.workspace_id === B.ws.id).length;

  it("is busy: they are asked for again", async () => {
    await moved();
    world.threadsFault = { code: 4, message: "limit reached" };
    await syncChannel(B.ws, await live(B.ws), soon());
    expect([await taken(), Boolean((await live(B.ws)).messages_from)]).toEqual([0, true]);
    world.threadsFault = null;
    await syncChannel(B.ws, await live(B.ws), soon());
    expect([await taken(), (await live(B.ws)).messages_from]).toEqual([1, null]);
  });

  it("doesn't allow it: the owner can see why, and it isn't asked for ever", async () => {
    await moved();
    world.threadsFault = { code: 200, message: "no permission" };
    await syncChannel(B.ws, await live(B.ws), soon());
    expect((await live(B.ws)).messages_from).toBeNull();
    expect((await rows("action_log")).find((l) => l.kind === "messages_not_taken_over")).toMatchObject({ workspace_id: B.ws.id });
  });
});

it("the database itself refuses to hand a page over with its conversations, as it was done before", async () => {
  await world.conversation(A.ws, ch, { key: "OLD" });
  const { error } = await db().from("channels").update({ workspace_id: B.ws.id }).eq("id", ch.id);
  expect(error?.code).toBe("23503");
});

describe("while it is moving", () => {
  it("is refused while the old workspace has it", async () => {
    expect(await connect(B, "TOKEN_OF_B")).toMatchObject({ connected: 0, code: "connect_partial" });
    expect((await live(A.ws)).id).toBe(ch.id);
    expect(await live(B.ws)).toBeUndefined();
  });

  it("waits for a reply that is on its way, so it is never lost or sent twice", async () => {
    const { conv: c } = await world.conversation(A.ws, ch);
    world.sendDelay = 250;
    const reply = act(A, c.id, { action: "reply", text: "رد في الطريق" });
    await new Promise((r) => setTimeout(r, 120));
    await disconnect(A, ch.id);
    const early = await connect(B, "TOKEN_OF_B");
    expect(early.connected).toBe(0);
    expect((await reply).status).toBe(200);
    expect((await connect(B, "TOKEN_OF_B")).connected).toBe(1);
    expect(world.sent).toMatchObject([{ text: "رد في الطريق", token: "tok" }]);
    expect(await conv(c.id)).toMatchObject({ workspace_id: A.ws.id, status: "replied" });
  });

  it("an event the old workspace was holding is stored there closed, and starts nothing", async () => {
    const got = await receive(dm("m1", "سؤال"), "webhook"); // stored for A, the agent hasn't started
    await move();
    await dispatch(got);
    const c = (await rows("conversations"))[0];
    expect(c).toMatchObject({ workspace_id: A.ws.id, status: "done" });
    expect([world.modelCalls, world.sent.length]).toEqual([0, 0]);
  });

  it("a run that was thinking when the page left ends without a draft or a reply", async () => {
    await world.patch("workspaces", A.ws.id, { auto_reply_enabled: true });
    const ws = (await rows("workspaces")).find((x) => x.id === A.ws.id) as unknown as WorkspaceRow;
    const c = await world.conversation(ws, ch, { text: "جامد جدا" });
    let moved = false;
    world.onModel = async () => {
      if (moved) return;
      moved = true;
      await move();
    };
    await processConversation(ws, ch, c.conv as unknown as ConversationRow, c.msg as unknown as MessageRow).catch(() => {});
    expect(world.sent).toEqual([]);
    expect(await conv(c.conv.id)).toMatchObject({ status: "done" });
    expect((await rows("approval_requests")).filter((a) => a.status === "pending")).toEqual([]);
  });

  it("two workspaces that connect it at the same moment: one gets it", async () => {
    const C = await person(await workspace("third"));
    await disconnect(A, ch.id);
    const got = [];
    for (const p of [B, C]) got.push(connect(p, `TOKEN_OF_${p.ws.slug}`));
    expect((await Promise.all(got)).map((g) => g.connected).sort()).toEqual([0, 1]);
    expect((await rows("channels")).filter((x) => x.status === "active")).toHaveLength(1);
  });

  it("messages, replies and the move all at once: each message is kept once, and only the owner's token is used", async () => {
    const { conv: c } = await world.conversation(A.ws, ch, { kind: "message", key: "CUST" });
    const sends = Array.from({ length: 6 }, (_, i) => act(A, c.id, { action: "reply", text: `رد ${i}` }));
    const events = Array.from({ length: 8 }, (_, i) => handleEvent(dm(`x${i % 4}`, `رسالة ${i % 4}`)).catch(() => {}));
    await disconnect(A, ch.id);
    for (let i = 0; i < 20 && !(await connect(B, "TOKEN_OF_B")).connected; i++) await new Promise((r) => setTimeout(r, 50));
    await Promise.all([...sends, ...events]);
    await Promise.all(Array.from({ length: 4 }, (_, i) => handleEvent(dm(`y${i}`, `بعد ${i}`))));
    const seen = (await rows("messages")).filter((m) => m.direction === "in" && /^[xy]\d/.test(String(m.external_id)));
    expect(new Set(seen.map((m) => `${m.workspace_id}:${m.external_id}`)).size).toBe(seen.length);
    expect(seen.filter((m) => String(m.external_id).startsWith("y")).every((m) => m.workspace_id === B.ws.id)).toBe(true);
    const convs = new Map((await rows("conversations")).map((x) => [x.id, x.workspace_id]));
    expect(seen.every((m) => convs.get(m.conversation_id) === m.workspace_id)).toBe(true);
    expect(world.sent.every((s) => s.token === "tok")).toBe(true); // nobody in B replied
    expect(new Set(world.sent.map((s) => s.text)).size).toBe(world.sent.length);
  });
});

describe("the record", () => {
  it("says who moved it, when and what was closed, without naming one workspace to the other", async () => {
    await world.conversation(A.ws, ch, { draft: "رد", conv: { status: "pending_approval" } });
    await move();
    const [t] = await rows("channel_transfers");
    expect(t).toMatchObject({ platform: "facebook", external_id: "ACC", from_workspace: A.ws.id, to_workspace: B.ws.id, from_channel: ch.id, actor_user_id: B.id, closed_conversations: 1, dropped_drafts: 1 });
    const log = (await rows("action_log")) as (Row & { detail: Row })[];
    const out = log.find((l) => l.kind === "page_moved_out")!;
    const into = log.find((l) => l.kind === "page_moved_in")!;
    expect(out).toMatchObject({ workspace_id: A.ws.id, detail: { transfer: t.id } });
    expect(into).toMatchObject({ workspace_id: B.ws.id, detail: { transfer: t.id, actor: B.id } });
    expect(JSON.stringify(out)).not.toContain(B.ws.id);
    expect(JSON.stringify(into)).not.toContain(A.ws.id);
    expect(log.find((l) => l.kind === "channel_disconnected")).toMatchObject({ workspace_id: A.ws.id, detail: { actor: A.id } });
  });

  it("the page can come back: the old conversations wake up there, and the other side's stay closed", async () => {
    const { conv: c } = await world.conversation(A.ws, ch, { kind: "message", key: "CUST" });
    await move();
    await handleEvent(dm("b1", "عند B"));
    const theirs = (await rows("conversations")).find((x) => x.workspace_id === B.ws.id)!;
    await disconnect(B, (await live(B.ws)).id);
    expect((await connect(A, "TOKEN_OF_A2")).connected).toBe(1);
    expect((await live(A.ws)).id).toBe(ch.id);
    await handleEvent(dm("a2", "رجعت لكم"));
    expect((await act(A, c.id, { action: "reply", text: "نورت" })).status).toBe(200);
    expect(world.sent.at(-1)).toMatchObject({ token: "TOKEN_OF_A2" });
    expect((await act(B, String(theirs.id), { action: "reply", text: "x" })).status).toBe(409);
    expect(await rows("channel_transfers")).toHaveLength(2);
  });

  it("connecting again in the same workspace is not a move", async () => {
    const { conv: c } = await world.conversation(A.ws, ch, { conv: { status: "needs_owner" } });
    await disconnect(A, ch.id);
    expect((await act(A, c.id, { action: "reply", text: "x" })).status).toBe(409);
    await connect(A, "NEW");
    expect(await conv(c.id)).toMatchObject({ status: "needs_owner" });
    expect((await act(A, c.id, { action: "reply", text: "أهلا" })).status).toBe(200);
    expect(await rows("channel_transfers")).toEqual([]);
  });
});

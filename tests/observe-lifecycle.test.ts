import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Inbox, type Said } from "./helpers/inbox";
import { act, decide, person, type Person } from "./helpers/people";
import { LIFECYCLE, minutesAgo, newWorld, world } from "./helpers/world";

/**
 * Observe mode, private messages with versions, and reading messages back, together. The providers themselves are
 * watched, so a call counts even if nothing wrote it down. Needs the same database as message-recovery-runtime.test.ts:
 *   TEST_POSTGREST_URL=... TEST_MESSAGE_LIFECYCLE=1 npx vitest run tests/observe-lifecycle.test.ts
 */
const h = vi.hoisted(() => ({ mode: "observe" as "observe" | "full", recovery: "off" as "off" | "compare" | "store", asked: 0 }));
vi.mock("../src/config", async (o) => ({ ...(await o<object>()), processingMode: () => h.mode, messageRecoveryMode: () => h.recovery }));
const spy = vi.hoisted(() => () => {
  const ask = async (args: { prompt: string; schema: { shape: Record<string, unknown> } }) => (h.asked++, (await import("./helpers/world")).llmMock.fastStructured(args));
  return { write: ask, fast: ask };
});
vi.mock("../src/lib/llm/gemini", () => ({ geminiProvider: spy() }));
vi.mock("../src/lib/llm/claude", () => ({ claudeProvider: spy() }));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));

import { processBacklog, recoverInterrupted, retryFailed } from "../src/lib/agent";
import { db } from "../src/lib/db";
import { captureWork } from "../src/lib/message-work";
import { autoKey, sendOnce } from "../src/lib/outbound";
import { syncChannel } from "../src/lib/sync";
import { resumeApproval } from "../src/modules/approvals/decisions";
import { applyDeletions, takeDeletion } from "../src/modules/events/deletions";
import { handleEvent, receive } from "../src/modules/events/engine";
import { dailyTick, tick } from "../src/modules/jobs/tick";
import { recoverMessages } from "../src/modules/recovery/run";
import type { ApprovalRow, ChannelRow, ConversationRow, DraftRow, IncomingMessage, MessageRow, WorkspaceRow } from "../src/shared/types";

const PARKED = { status: "needs_owner", decision_reason: "observe: waiting for a person", error: null };
const RECOVERED = { status: "needs_owner", decision_reason: "message recovered; review conversation" };
let ws: WorkspaceRow, ch: ChannelRow, owner: Person, inbox: Inbox, tag = "";
const P = (x: string) => `${x}-${tag}`;
const rows = async <T>(t: string) => (await world.rows(t)) as unknown as T[];
const live = async () => (await rows<ChannelRow>("channels")).find((c) => c.id === ch.id)!;
const chat = async (name: string) => (await rows<ConversationRow>("conversations")).find((c) => c.contact_id === P(name))!;
const messages = async (name: string) => { const c = await chat(name); return (await rows<MessageRow>("messages")).filter((m) => m.conversation_id === c.id); };
const event = (name: string, id: string, min: number, o: Partial<IncomingMessage> = {}) =>
  ({ type: "message", platform: "instagram", accountId: "ACC", contactId: P(name), messageId: P(id), text: `نص ${id}`, fromPage: false, createdAt: minutesAgo(min), raw: null, ...o }) as IncomingMessage;
const said = (id: string, min: number, o: Partial<Said> = {}): Said => ({ id: P(id), at: minutesAgo(min), text: `نص ${id}`, ...o });
const rpc = async (name: string, args: object) => { const r = await db().rpc(name, args); if (r.error) throw new Error(r.error.message); return r.data; };
const enable = (on: boolean) => rpc("enable_message_recovery", { p_workspace: ws.id, p_channel: ch.id, p_enabled: on, p_starts_at: minutesAgo(60 * 24 * 6) });
const recover = async () => { await db().from("message_recovery").update({ next_run_at: minutesAgo(1) }).eq("channel_id", ch.id); return recoverMessages(await live(), { sleep: async () => {} }); };
/** Everything that would reach a provider, a customer or the owner's phone, and every piece of work for the agent. */
const outside = async () => ({
  asked: h.asked, sent: world.sent.length, hidden: world.hidden.length, telegram: world.telegram.length,
  runs: (await rows("agent_executions")).length, drafts: (await rows("drafts")).length, asks: (await rows("approval_requests")).length, actions: (await rows("outbound_actions")).length,
  work: (await rows<{ type: string }>("jobs")).filter((j) => ["run_agent", "send_notification", "execute_approval"].includes(j.type)).length,
});
/** What the scheduler runs, twenty minutes from now, so that everything is due. */
async function everyJob() {
  vi.useFakeTimers({ now: Date.now() + 20 * 60_000, toFake: ["Date"] });
  try {
    await syncChannel(ws, await live(), Date.now() + 20_000);
    await tick(Date.now() + 20_000);
    await dailyTick(Date.now() + 20_000);
    await retryFailed(ws);
    await recoverInterrupted(ws, Date.now() + 20_000);
    await processBacklog(ws, await live(), Date.now() + 20_000);
  } finally { vi.useRealTimers(); }
}
/** A page that has proven itself, as message-recovery-runtime.test.ts explains. */
async function proven() {
  await enable(true);
  await handleEvent(event("witness", "W", 90));
  inbox.add(P("witness"), [said("W", 90)]);
  h.recovery = "store";
  expect(await recover()).toMatchObject({ recovery: "compared", witnesses: 1 });
}

describe.skipIf(!LIFECYCLE)("observe mode with versions", () => {
  beforeEach(async () => {
    for (const k of ["error", "warn", "log", "info"] as const) vi.spyOn(console, k).mockImplementation(() => {});
    Object.assign(h, { mode: "observe", recovery: "off", asked: 0 });
    tag = randomUUID().slice(0, 8);
    await newWorld();
    world.inbox = inbox = new Inbox();
    ({ ws, ch } = await world.setup({ auto: true })); // automatic replies are on
    owner = await person(ws);
  });

  it("the sending door: a versioned reply leaves only in a person's name, however good its work is", async () => {
    await handleEvent(event("a", "A", 5));
    const [msg] = await messages("a");
    const c = await captureWork(await live(), await chat("a"), msg);
    if ("state" in c) throw new Error(c.state);
    const r = { ws, channel: await live(), conv: await chat("a"), target: msg, work: c.work, text: "x", key: autoKey(msg.id) };
    const denied = { errorCode: "automation_disabled" };
    await expect(sendOnce({ ...r, kind: "auto_reply" })).rejects.toMatchObject(denied);
    await expect(sendOnce({ ...r, kind: "quick_reply", actor: owner.id, approvedBy: owner.id })).rejects.toMatchObject(denied);
    await expect(sendOnce({ ...r, kind: "owner_reply" })).rejects.toMatchObject(denied);
    await expect(sendOnce({ ...r, kind: "owner_reply", approvedBy: owner.id })).rejects.toMatchObject(denied);
    expect([await rows("outbound_actions"), world.sent]).toEqual([[], []]);
    expect((await act(owner, (await chat("a")).id, { action: "reply", text: "أهلا" })).status).toBe(200);
    expect([world.sent.length, (await chat("a")).status, h.asked]).toEqual([1, "replied", 0]);
  });

  it("an unknown outcome is never sent again by itself, and a person settles it", async () => {
    await handleEvent(event("a", "A", 5));
    const { id } = await chat("a");
    world.send = "accept_then_drop";
    world.readable = false;
    expect((await act(owner, id, { action: "reply", text: "أهلا" })).body.code).toBe("send_unknown");
    world.send = "ok";
    await everyJob();
    h.mode = "full";
    await everyJob();
    expect(world.sent).toHaveLength(1);
    h.mode = "observe";
    expect((await act(owner, id, { action: "reply", text: "أهلا" })).status).toBe(409);
    expect(world.sent).toHaveLength(1);
    expect(h.asked).toBe(0);
  });

  it("two messages at the same moment, and one that comes late: with a person, never in the queue, and nothing is opened again", async () => {
    const at = minutesAgo(5);
    await handleEvent(event("same", "S1", 5, { createdAt: at }));
    await handleEvent(event("same", "S2", 5, { createdAt: at }));
    expect(await chat("same")).toMatchObject(PARKED);
    await handleEvent(event("closed", "C2", 5));
    const closed = (await chat("closed")).id;
    await db().from("conversations").update({ status: "done", decision_reason: "handled by owner" }).eq("id", closed);
    expect(await handleEvent(event("closed", "C1", 30))).toEqual({ skipped: "late" });
    expect([(await messages("closed")).length, (await chat("closed")).status]).toEqual([2, "done"]);
    await everyJob();
    h.mode = "full";
    await everyJob();
    expect([(await chat("same")).status, (await chat("closed")).status]).toEqual(["needs_owner", "done"]);
    expect(await outside()).toMatchObject({ asked: 0, sent: 0, runs: 0, drafts: 0, actions: 0, work: 0 });
  });

  /** Written in full mode, with a request for approval. */
  async function drafted() {
    h.mode = "full";
    world.cls = { ...world.cls, category: "question" };
    await handleEvent(event("a", "A", 20));
    Object.assign(h, { mode: "observe", asked: 0 });
    const [[d], [q]] = [await rows<DraftRow>("drafts"), await rows<ApprovalRow>("approval_requests")];
    expect([d.status, q.status]).toEqual(["pending", "pending"]);
    return { d, q, id: (await chat("a")).id };
  }

  it("a late message takes the draft that didn't know of it out of the way", async () => {
    const { d, q, id } = await drafted();
    expect(await handleEvent(event("a", "A0", 40))).toEqual({ skipped: "late" });
    expect([(await rows<DraftRow>("drafts"))[0].status, (await rows<ApprovalRow>("approval_requests"))[0].status]).toEqual(["rejected", "cancelled"]);
    expect((await decide(owner, q.id, { decision: "approve", fingerprint: q.fingerprint })).status).toBe(409);
    expect((await act(owner, id, { action: "reply", text: d.text, draftId: d.id })).status).toBeGreaterThanOrEqual(400);
    expect([world.sent, h.asked]).toEqual([[], 0]);
  });

  it("an approval that was given but not carried out is not carried out by a job", async () => {
    const { q } = await drafted();
    await world.patch("approval_requests", q.id, { status: "approved", decided_by: owner.id, decided_at: minutesAgo(5) });
    expect(await resumeApproval(ws, q.id)).toBe("cancelled");
    expect([world.sent, (await rows<DraftRow>("drafts"))[0].status]).toEqual([[], "pending"]);
  });

  // Once the database enforces versions there are no such drafts any more: it closes them, and takes no new ones.
  it.skipIf(process.env.TEST_MESSAGE_ENFORCED === "1")("a draft from before versions: one's own words go out, and the draft ends with them", async () => {
    const { conv, draft } = await world.conversation(ws, ch, { kind: "message", key: "OLD", text: "سؤال", draft: "رد قديم", conv: { status: "pending_approval" } });
    await world.patch("drafts", draft!.id, { context_rev: null });
    const r = await act(owner, conv.id, { action: "reply", text: "كلامي أنا", draftId: draft!.id });
    expect([r.status, world.sent.map((s) => s.text), h.asked]).toEqual([200, ["كلامي أنا"], 0]);
    expect((await rows<DraftRow>("drafts"))[0].status).not.toBe("pending");
  });

  it("an unsent message disappears in observe mode too, and its copy is refused", async () => {
    await handleEvent(event("a", "A", 5));
    await takeDeletion({ type: "message_deleted", platform: "instagram", accountId: "ACC", contactId: P("a"), messageId: P("A"), direction: "in", occurredAt: new Date().toISOString() });
    expect(await applyDeletions(Date.now() + 9000)).toEqual({ applied: 1, failed: 0 });
    expect(await handleEvent(event("a", "A", 5))).toMatchObject({ skipped: expect.any(String) });
    await proven();
    inbox.add(P("a"), [said("A", 30)]);
    await recover();
    expect((await messages("a")).filter((m) => m.text.includes("نص A"))).toEqual([]);
    await everyJob();
    expect(h.asked).toBe(0);
  });

  describe.each(["observe", "full"] as const)("reading back in %s mode", (mode) => {
    it.each(["compare", "store"] as const)("%s starts nothing, now or after the mode is switched either way", async (recovery) => {
      await proven();
      Object.assign(h, { mode, recovery });
      const before = await outside();
      inbox.add(P("a"), [said("A", 30)]);
      inbox.of(P("witness")).messages.push(said("W2", 20));
      expect(await recover()).toMatchObject(recovery === "store" ? { recovery: "verified", added: 2 } : { recovery: "compared", missing_here: 2 });
      expect(await outside()).toEqual(before);
      if (recovery === "store") for (const n of ["a", "witness"]) expect(await chat(n)).toMatchObject(RECOVERED);
      else expect((await rows("messages")).length).toBe(1);
      for (const next of ["observe", "full", "observe", "full"] as const) {
        h.mode = next;
        await everyJob();
      }
      expect(await outside()).toEqual(before);
      if (recovery === "store") for (const n of ["a", "witness"]) expect(await chat(n)).toMatchObject({ status: "needs_owner" });
    });
  });

  it("the webhook of a recovered message: once, to a person; switching to full doesn't bring it to the agent. In full mode the same event is worked on", async () => {
    await proven();
    inbox.add(P("a"), [said("A", 30)]);
    inbox.add(P("b"), [said("B", 30)]);
    await recover();
    const all = await Promise.all([1, 2, 3].map(() => handleEvent(event("a", "A", 30))));
    expect(all.filter((r) => !r.skipped)).toEqual([{ status: "observed" }]);
    expect(await chat("a")).toMatchObject(PARKED);
    expect((await messages("a")).length).toBe(1);
    h.mode = "full";
    await everyJob();
    expect(await handleEvent(event("a", "A", 30))).toMatchObject({ skipped: "duplicate" });
    expect([h.asked, world.sent]).toEqual([0, []]);
    expect(await handleEvent(event("b", "B", 30))).toMatchObject({ status: expect.any(String) });
    expect(h.asked).toBeGreaterThan(0);
  });

  it("recovery switched off in the middle: the worker that is still running stores nothing more, and nobody goes on for it", async () => {
    await proven();
    for (let i = 0; i < 4; i++) inbox.add(P(`p${i}`), [said(`M${i}`, 40)]);
    let read = 0;
    inbox.before = async (kind) => { if (kind === "chat" && ++read === 2) await enable(false); };
    expect(await recover()).toMatchObject({ recovery: "stopped", why: "changed" });
    const stored = (await rows("messages")).length;
    expect(stored).toBeLessThanOrEqual(2);
    inbox.before = null;
    expect(await recover()).toEqual({ recovery: "off" });
    h.recovery = "off"; // and the app's own switch, before the database is asked anything
    await enable(true);
    expect(await recover()).toEqual({ recovery: "off" });
    await everyJob();
    expect([(await rows("messages")).length, h.asked, world.sent.length]).toEqual([stored, 0, 0]);
  });

  it("a comment sync, and a run that was cut off, leave no queue behind", async () => {
    await receive(event("cut", "X", 10), "webhook"); // the run ended right here
    world.comments = [{ id: "C1", text: "سؤال", at: minutesAgo(3) }];
    await syncChannel(ws, await live(), Date.now() + 20_000);
    await everyJob();
    expect((await rows<ConversationRow>("conversations")).map((c) => c.status)).toEqual(["needs_owner", "needs_owner"]);
    h.mode = "full";
    await everyJob();
    expect([h.asked, world.sent, await rows("drafts")]).toEqual([0, [], []]);
  });
});

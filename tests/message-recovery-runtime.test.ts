import { createHash, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Inbox, type Said } from "./helpers/inbox";
import { LIFECYCLE, minutesAgo, newWorld, world } from "./helpers/world";

const set = vi.hoisted(() => ({ mode: "off" as "off" | "compare" | "store" }));
vi.mock("../src/config", async (o) => ({ ...(await o<typeof import("../src/config")>()), messageRecoveryMode: () => set.mode }));
vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { recoverInterrupted, retryFailed } from "../src/lib/agent";
import { connectChannel, db, releaseChannel } from "../src/lib/db";
import { recoverSends, resolveUnknown } from "../src/lib/outbound";
import { syncChannel } from "../src/lib/sync";
import { redraft, sendOwnerReply } from "../src/modules/approvals/owner-actions";
import { applyDeletions, takeDeletion } from "../src/modules/events/deletions";
import { handleEvent, receive } from "../src/modules/events/engine";
import { enqueueDue } from "../src/modules/jobs/schedule";
import { dailyTick, tick } from "../src/modules/jobs/tick";
import { recoverMessages } from "../src/modules/recovery/run";
import type { ActionRow, ChannelRow, ConversationRow, DraftRow, IncomingMessage, MessageRow, WorkspaceRow } from "../src/shared/types";

/**
 * Reading private messages back, through the real adapter, scan and database. Needs a throwaway Postgres with every
 * migration and message_lifecycle.sql, message_lifecycle_work.sql and message_recovery.sql of supabase/proposals:
 *   TEST_POSTGREST_URL=... TEST_MESSAGE_LIFECYCLE=1 npx vitest run tests/message-recovery-runtime.test.ts
 */

const ME = { id: "00000000-0000-4000-8000-000000000001", role: "owner" as const };
interface Recovery { channel_id: string; state: string; observed_until: string | null; verified_from: string | null; verified_until: string | null; next_run_at: string; last_error: string | null; last_result: Record<string, number> | null; progress: unknown; scan_id: string | null; failures: number; starts_at: string }
interface Gap { subject: string; reason: string; from_at: string; to_at: string; missing: number | null; tries: number; resolved_at: string | null; conversation_id: string | null }
let ws: WorkspaceRow, ch: ChannelRow, inbox: Inbox;
/** People have other ids in every test: whoever was excluded once stays excluded. */
let tag = "";
const P = (name: string) => `${name}-${tag}`;

const rows = async <T>(t: string) => (await world.rows(t)) as unknown as T[];
const live = async () => (await rows<ChannelRow>("channels")).find((c) => c.id === ch.id)!;
const chat = async (name: string, w = ws.id) => (await rows<ConversationRow & { unread: boolean }>("conversations")).find((c) => c.contact_id === P(name) && c.workspace_id === w)!;
const messages = async (name: string) => { const c = await chat(name); return c ? (await rows<MessageRow>("messages")).filter((m) => m.conversation_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at)) : []; };
const table = async <T>(t: string) => { const r = await db().from(t).select("*"); if (r.error) throw new Error(r.error.message); return r.data as T[]; };
const recovery = async () => (await table<Recovery>("message_recovery")).find((r) => r.channel_id === ch.id)!;
const gaps = async (o: { all?: boolean } = {}) => (await table<Gap>("message_recovery_gaps")).filter((g) => o.all || !g.resolved_at);
const rpc = async (name: string, args: object) => { const r = await db().rpc(name, args); if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code }); return r.data; };
const said = (id: string, minAgo: number, o: Partial<Said> = {}): Said => ({ id: P(id), at: minutesAgo(minAgo), text: `نص ${id}`, ...o });
const event = (name: string, id: string, minAgo: number, o: Partial<IncomingMessage> = {}): IncomingMessage =>
  ({ type: "message", platform: "instagram", accountId: "ACC", contactId: P(name), messageId: P(id), text: `نص ${id}`, fromPage: false, createdAt: minutesAgo(minAgo), raw: null, ...o }) as IncomingMessage;
const enable = (on = true, days = 6) => rpc("enable_message_recovery", { p_workspace: ws.id, p_channel: ch.id, p_enabled: on, p_starts_at: minutesAgo(60 * 24 * days) });
const due = async () => void (await db().from("message_recovery").update({ next_run_at: minutesAgo(1) }).eq("channel_id", ch.id));
const run = async (o: { budgetMs?: number } = {}) => { await due(); return recoverMessages(await live(), { sleep: async () => {}, ...o }); };
/** Everything recovery must never start. */
const started = async () => ({ ai: world.modelCalls, sent: world.sent.length, telegram: world.telegram.length, jobs: (await rows("jobs")).length, runs: (await rows("agent_executions")).length, drafts: (await rows("drafts")).length, asks: (await rows("approval_requests")).length, actions: (await rows("outbound_actions")).length, events: (await rows("inbound_events")).length });

/** A connection that has proven itself: a webhook message that the platform shows under the same id. */
async function proven(o: { auto?: boolean } = {}) {
  ({ ws, ch } = await world.setup({ platform: "instagram", auto: o.auto ?? false }));
  await world.insert("workspace_members", { workspace_id: ws.id, user_id: ME.id, role: "owner" });
  world.cls = { ...world.cls, category: o.auto ? "praise" : "question" };
  await enable();
  await handleEvent(event("witness", "W1", 90));
  inbox.add(P("witness"), [said("W1", 90)]);
  set.mode = "store";
  expect(await run()).toMatchObject({ recovery: "compared", witnesses: 1 });
  expect((await recovery()).state).toBe("working");
}

describe.skipIf(!LIFECYCLE)("reading private messages back", () => {
  beforeEach(async () => {
    for (const h of ["error", "warn", "log", "info"] as const) vi.spyOn(console, h).mockImplementation(() => {});
    set.mode = "off";
    tag = randomUUID().slice(0, 8);
    await newWorld();
    world.inbox = inbox = new Inbox();
  });

  describe("switched off, comparing, storing", () => {
    it("needs three things: the switch, the page's own switch, and proof. Without one nothing is stored", async () => {
      ({ ws, ch } = await world.setup({ platform: "instagram", auto: false }));
      inbox.add(P("a"), [said("A", 60)]);
      expect(await recoverMessages(await live())).toEqual({ recovery: "off" });
      set.mode = "store";
      expect(await recoverMessages(await live())).toEqual({ recovery: "off" });
      expect(inbox.asked.list).toBe(0);
      await enable();
      for (let i = 0; i < 2; i++) expect(await run()).toMatchObject({ recovery: "compared", missing_here: 1, witnesses: 0 });
      expect([(await recovery()).state, (await recovery()).observed_until, (await rows("messages")).length]).toEqual(["unproven", null, 0]);
      await enable(false);
      expect(await run()).toEqual({ recovery: "off" });
    });

    it("the scheduler asks for it only when it is on and due, and it starts by itself after a new connection", async () => {
      await proven();
      const added = async () => { await db().from("jobs").delete().eq("type", "recover_messages"); await enqueueDue({ sync: true }); return (await rows<{ type: string; payload: unknown }>("jobs")).filter((j) => j.type === "recover_messages").length; };
      await due();
      set.mode = "off";
      expect(await added()).toBe(0);
      set.mode = "store";
      expect(await added()).toBe(1);
      await run();
      expect(await added()).toBe(0);
      await world.patch("channels", ch.id, { access_token: ch.access_token + "x" });
      expect(await added()).toBe(1);
    });

    it("comparing keeps no word and no id: not in a table, a log, an address or an error", async () => {
      await proven();
      set.mode = "compare";
      inbox.add(P("secret-person"), [said("SECRET1", 60), said("SECRET2", 50, { fromPage: true })], { name: `اسم ${tag}` });
      inbox.add(P("secret-bad"), [said("SECRET3", 60)]);
      inbox.fault = (kind, _n, id) => (kind === "chat" && id.includes("secret-bad") ? { code: 100, message: `Object with ID '${id}' does not exist` } : null);
      const lines: string[] = [];
      for (const h of ["error", "warn", "log", "info"] as const) vi.spyOn(console, h).mockImplementation((...a) => void lines.push(JSON.stringify(a)));
      const addresses: string[] = [];
      vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => { const u = String(i instanceof Request ? i.url : i); if (u.includes("db.test")) addresses.push(decodeURIComponent(u)); return world.fetch(i, init); });
      const before = await recovery();
      expect(await run()).toMatchObject({ recovery: "compared", missing_here: 2, known: 1, unreadable: 1 });
      await due();
      await enqueueDue({ sync: true });
      await tick(Date.now() + 20_000);
      const [job] = (await rows<{ type: string; result: unknown }>("jobs")).filter((j) => j.type === "recover_messages");
      expect(job.result).toMatchObject({ recovery: "compared" });
      const kept: string[] = [];
      for (const t of ["messages", "conversations", "inbound_events", "jobs", "action_log", "message_recovery", "message_recovery_gaps", "outbound_actions", "agent_executions"]) for (const r of await table<object>(t)) kept.push(JSON.stringify(r));
      for (const [where, text] of [["tables", kept], ["logs", lines], ["addresses", addresses]] as const) for (const x of ["SECRET", "secret-", `اسم ${tag}`]) expect(text.filter((l) => l.includes(x)), `${x} in ${where}`).toEqual([]);
      expect(await recovery()).toMatchObject({ observed_until: before.observed_until, verified_until: before.verified_until });
      expect(await gaps({ all: true })).toEqual([]);
    });

    it("the record of a comparison takes numbers and nothing else", async () => {
      await proven();
      await due();
      const s = (await rpc("begin_recovery_scan", { p_workspace: ws.id, p_channel: ch.id, p_connection: (await live()).connection_rev, p_mode: "compare", p_delay_seconds: 900, p_lease_seconds: 300 })) as { scan: string };
      for (const bad of [{ x: "M1" }, { "id-1": 1 }, { a: { b: 1 } }, [1], null]) await expect(rpc("finish_recovery_comparison", { p_workspace: ws.id, p_channel: ch.id, p_connection: (await live()).connection_rev, p_scan: s.scan, p_counts: bad, p_wait_seconds: 1 })).rejects.toThrow();
    });
  });

  describe("what recovery alone may start: nothing", () => {
    it("no model, reply, notice, draft or job; not then, nor at the next syncs and daily runs, with automatic replies on", async () => {
      await proven({ auto: true });
      await receive(event("busy", "B1", 60), "webhook"); // "new", and nobody got to it
      await db().from("conversations").update({ status: "error", error: "x" }).eq("id", (await chat("witness")).id);
      const before = await started();
      inbox.add(P("a"), [said("A1", 60), said("A2", 50)]);
      inbox.add(P("b"), [said("B", 60), said("Bout", 55, { fromPage: true })]);
      inbox.add(P("busy"), [said("B1", 60), said("B2", 40)]);
      inbox.of(P("witness")).messages.push(said("W2", 30));
      expect(await run()).toMatchObject({ recovery: "verified", added: 6 });
      expect(await started()).toEqual(before);
      for (const n of ["a", "busy", "witness"]) expect(await chat(n), n).toMatchObject({ status: "needs_owner", decision_reason: "message recovered; review conversation", unread: true });
      expect((await chat("b")).status).toBe("replied");
      vi.useFakeTimers({ now: Date.now() + 20 * 60_000, toFake: ["Date"] });
      try {
        set.mode = "off";
        await syncChannel(ws, await live(), Date.now() + 20_000);
        await tick(Date.now() + 20_000);
        await dailyTick(Date.now() + 20_000);
        await retryFailed(ws);
        await recoverInterrupted(ws, Date.now() + 20_000);
      } finally { vi.useRealTimers(); }
      expect({ ...(await started()), jobs: 0 }).toEqual({ ...before, jobs: 0 });
      expect((await rows<{ type: string }>("jobs")).filter((j) => ["run_agent", "send_notification", "execute_approval", "process_event"].includes(j.type))).toEqual([]);
    });

    it("the owner can go on from there: a draft when asked for, and a reply", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 60)]);
      await run();
      const c = await chat("a");
      expect((await redraft(ws, c.id)).status).toBe("pending_approval");
      expect(await sendOwnerReply(ws, c.id, "رد", undefined, ME.id, "owner")).toMatchObject({ ok: true });
      expect(world.sent).toHaveLength(1);
    });
  });

  describe("what it does to a chat", () => {
    it("by status, and by who wrote last", async () => {
      const cases: [string, number, boolean, string][] = [
        // status before, minutes ago (the stored one is 60 minutes old), from the page, status after
        ...["replied", "auto_replied", "done", "needs_owner", "error", "new", "pending_approval"].map((s) => [s, 30, false, "needs_owner"] as [string, number, boolean, string]),
        ["ignored", 30, false, "ignored"],
        ...["needs_owner", "error", "new", "pending_approval", "replied"].map((s) => [s, 30, true, "replied"] as [string, number, boolean, string]),
        ["done", 30, true, "done"], ["ignored", 30, true, "ignored"], ["auto_replied", 30, true, "replied"],
        ...["replied", "auto_replied", "done", "ignored", "new", "error", "needs_owner"].flatMap((s) => [[s, 80, false, s], [s, 80, true, s]] as [string, number, boolean, string][]),
        ["pending_approval", 80, false, "needs_owner"],
      ];
      await proven();
      for (const [i, c] of cases.entries()) {
        await receive(event(`p${i}`, `L${i}`, 60), "webhook");
        await db().from("conversations").update({ status: c[0], decision_reason: "x" }).eq("id", (await chat(`p${i}`)).id);
        inbox.add(P(`p${i}`), [said(`L${i}`, 60), said(`R${i}`, c[1], { fromPage: c[2] })]);
      }
      const before = await started();
      expect(await run()).toMatchObject({ recovery: "verified", added: cases.length });
      expect(await started()).toEqual(before);
      for (const [i, c] of cases.entries()) {
        const v = await chat(`p${i}`);
        expect([i, c, v.status, v.last_message_text], JSON.stringify(c)).toEqual([i, c, c[3], c[1] < 60 ? `نص R${i}` : `نص L${i}`]);
      }
      expect(await run()).toMatchObject({ recovery: "verified", added: 0 });
    });

    it("a draft that was written before is set aside, and can't be sent", async () => {
      await proven();
      await handleEvent(event("a", "A", 60));
      const [d] = (await rows<DraftRow>("drafts")).filter((x) => x.status === "pending").slice(-1);
      inbox.add(P("a"), [said("OLD", 70), said("A", 60)]);
      await run();
      expect(await chat("a")).toMatchObject({ status: "needs_owner", decision_reason: "an older message arrived; review conversation" });
      await expect(sendOwnerReply(ws, (await chat("a")).id, d.text, d.id, ME.id, "owner")).rejects.toMatchObject({ errorCode: "draft_already_handled" });
      expect(world.sent).toHaveLength(0);
    });

    it("when the platform shows something it can't give us yet, nobody is said to have had the last word", async () => {
      await proven();
      await receive(event("a", "A", 60), "webhook");
      await db().from("conversations").update({ status: "replied" }).eq("id", (await chat("a")).id);
      inbox.add(P("a"), [said("A", 60), said("A2", 30), said("answer", 3, { fromPage: true })]);
      await run();
      expect([(await chat("a")).status, (await messages("a")).length]).toEqual(["replied", 2]);
    });

    it("two messages in the same second, both ways: the order is unknown, so nothing is decided", async () => {
      await proven();
      await receive(event("a", "A", 60), "webhook");
      await db().from("conversations").update({ status: "replied" }).eq("id", (await chat("a")).id);
      const at = minutesAgo(30);
      inbox.add(P("a"), [said("A", 60), said("x", 0, { at }), said("y", 0, { at, fromPage: true })]);
      await run();
      expect([(await chat("a")).status, (await messages("a")).length]).toEqual(["replied", 3]);
    });
  });

  describe("the webhook comes after all", () => {
    it("the message becomes a live one: worked on once, however often it is delivered", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 30)]);
      await run();
      const ai = world.modelCalls;
      expect((await messages("a"))[0].recovered_at).toBeTruthy();
      const all = await Promise.all([1, 2, 3, 4, 5].map(() => handleEvent(event("a", "A", 30))));
      expect(all.filter((r) => !r.skipped)).toHaveLength(1);
      expect(world.modelCalls).toBeGreaterThan(ai);
      const after = world.modelCalls;
      expect([(await messages("a")).length, (await messages("a"))[0].recovered_at, (await chat("a")).status]).toEqual([1, null, "pending_approval"]);
      await handleEvent(event("a", "A", 30));
      expect(world.modelCalls).toBe(after);
    });

    it("the database itself lets one caller have it, on separate connections", async () => {
      await proven();
      for (let i = 0; i < 10; i++) inbox.add(P(`a${i}`), [said(`A${i}`, 30)]);
      await run();
      for (let i = 0; i < 10; i++) {
        const c = await chat(`a${i}`);
        const got = await Promise.all([1, 2, 3, 4, 5, 6].map(() => rpc("record_versioned_inbound_message", { p_workspace: ws.id, p_channel: ch.id, p_conversation: c.id, p_external_id: P(`A${i}`), p_text: "x", p_author: null, p_created_at: (c as unknown as { last_inbound_at: string }).last_inbound_at })));
        expect(got.map((g) => (g as { outcome: string }).outcome).sort(), String(i)).toEqual(["adopted", "known", "known", "known", "known", "known"]);
      }
    });

    it("once means once, also when the chat looks as recovery left it again", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 30)]);
      await run();
      const c = await chat("a");
      const again = () => rpc("record_versioned_inbound_message", { p_workspace: ws.id, p_channel: ch.id, p_conversation: c.id, p_external_id: P("A"), p_text: "x", p_author: null, p_created_at: c.last_inbound_at });
      expect(await again()).toMatchObject({ outcome: "adopted" });
      await db().from("conversations").update({ status: "needs_owner", decision_reason: "message recovered; review conversation" }).eq("id", c.id);
      expect(await again()).toEqual({ outcome: "known" });
    });

    it("with automatic replies on it is answered once", async () => {
      await proven({ auto: true });
      const sent = world.sent.length;
      inbox.add(P("a"), [said("A", 30)]);
      await run();
      await Promise.all([1, 2, 3].map(() => handleEvent(event("a", "A", 30))));
      expect([world.sent.length - sent, (await chat("a")).status]).toEqual([1, "auto_replied"]);
    });

    it("nobody works on it when it is no longer that message, or the chat is somebody else's by now", async () => {
      const cases: Record<string, () => Promise<unknown>> = {
        "the owner answered": async () => sendOwnerReply(ws, (await chat("a")).id, "رد", undefined, ME.id, "owner"),
        "the owner closed it": async () => db().from("conversations").update({ status: "done", decision_reason: "handled by owner" }).eq("id", (await chat("a")).id),
        "the owner asked for a draft": async () => redraft(ws, (await chat("a")).id),
        "a newer message came": async () => receive(event("a", "NEWER", 1), "webhook"),
        "an answer from the phone came": async () => handleEvent(event("a", "PHONE", 1, { fromPage: true })),
        "it was deleted": async () => { await takeDeletion({ type: "message_deleted", platform: "instagram", accountId: "ACC", contactId: P("a"), messageId: P("A"), direction: "in", occurredAt: new Date().toISOString() }); },
        "it was deleted and erased": async () => { await takeDeletion({ type: "message_deleted", platform: "instagram", accountId: "ACC", contactId: P("a"), messageId: P("A"), direction: "in", occurredAt: new Date().toISOString() }); await applyDeletions(Date.now() + 9000); },
      };
      for (const [name, change] of Object.entries(cases)) {
        tag = randomUUID().slice(0, 8);
        await newWorld();
        world.inbox = inbox = new Inbox();
        await proven({ auto: name !== "the owner asked for a draft" });
        inbox.add(P("a"), [said("A", 30)]);
        await run();
        await change();
        const [ai, sent, c] = [world.modelCalls, world.sent.length, await chat("a")];
        expect((await handleEvent(event("a", "A", 30))).skipped, name).toBeTruthy();
        expect([world.modelCalls - ai, world.sent.length - sent, (await chat("a")).status], name).toEqual([0, 0, c.status]);
      }
    });

    it("too old to be answered, or at another time than the platform said: kept, and nothing more", async () => {
      await proven({ auto: true });
      inbox.add(P("a"), [said("A", 60 * 25)]);
      inbox.add(P("b"), [said("B", 60)]);
      await run();
      const ai = world.modelCalls;
      expect((await handleEvent(event("a", "A", 60 * 25))).skipped).toBeTruthy();
      expect((await handleEvent(event("b", "B", 50))).skipped).toBeTruthy();
      expect([world.modelCalls - ai, Boolean((await messages("b"))[0].recovered_at)]).toEqual([0, true]);
    });

    it("the real words take the place of 'no text'", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 30, { text: null })]);
      await run();
      expect((await messages("a"))[0].text).toContain("من غير نص");
      await handleEvent(event("a", "A", 30));
      expect((await messages("a"))[0].text).toBe("نص A");
    });

    it("before or during recovery: stored once, whoever is first", async () => {
      await proven();
      await handleEvent(event("a", "A", 60));
      inbox.add(P("a"), [said("A", 60)]);
      inbox.add(P("b"), [said("B", 60)]);
      const status = (await chat("a")).status;
      inbox.before = async (kind, n) => { if (kind === "list" && n > 1) await handleEvent(event("b", "B", 60)); };
      await run();
      await Promise.all([run(), handleEvent(event("b", "B", 60))]);
      expect([(await messages("a")).length, (await messages("b")).length, (await chat("a")).status]).toEqual([1, 1, status]);
      expect((await messages("a"))[0].recovered_at).toBeNull();
    });
  });

  describe("deleted messages and deleted people", () => {
    const unsend = async (name: string, id: string) => { await takeDeletion({ type: "message_deleted", platform: "instagram", accountId: "ACC", contactId: P(name), messageId: P(id), direction: "in", occurredAt: new Date().toISOString() }); };
    it("a message that was unsent before, during or after stays away, also when the platform still lists it", async () => {
      await proven();
      await unsend("a", "A");
      inbox.add(P("a"), [said("A", 60)]);
      inbox.add(P("b"), [said("B1", 60), said("B2", 50)]);
      await run();
      expect(await chat("a")).toBeUndefined();
      await unsend("b", "B1"); // on record, not erased yet
      await run();
      await applyDeletions(Date.now() + 9000);
      await run();
      expect((await messages("b")).map((m) => m.text)).toEqual(["", "نص B2"]);
      inbox.add(P("c"), [said("C", 60)]);
      inbox.before = async (kind) => { if (kind === "chat") await unsend("c", "C"); };
      await run();
      expect(await messages("c")).toEqual([]);
    });

    it("a person whose data was deleted on request is never read back: not by a scan under way, another connection or another workspace", async () => {
      await proven();
      inbox.add(P("gone"), [said("G", 60)]);
      inbox.add(P("a"), [said("A", 60)]);
      const exclude = () => rpc("exclude_person_from_recovery", { p_platform: "instagram", p_account: "ACC", p_contact: P("gone") });
      // While the scan has the first chat in its hands.
      inbox.before = async (kind) => { if (kind === "chat") { inbox.before = null; await exclude(); } };
      expect(await run()).toMatchObject({ recovery: "stopped", why: "changed" });
      await run();
      expect([await chat("gone"), (await messages("a")).length]).toEqual([undefined, 1]);
      expect(inbox.read.filter((p) => p === P("gone")).length).toBeLessThanOrEqual(1);
      expect((await table<{ subject: string }>("message_recovery_exclusions")).filter((x) => x.subject.includes("gone"))).toEqual([]); // a digest
      // Connected again.
      await world.patch("channels", ch.id, { access_token: ch.access_token + "x" });
      await run();
      await run();
      expect(await chat("gone")).toBeUndefined();
      // Another workspace takes the page over, with its unanswered messages.
      const other = (await world.insert("workspaces", { slug: "other", name: "Other", brand: {} })) as unknown as WorkspaceRow;
      await world.insert("workspace_members", { workspace_id: other.id, user_id: ME.id, role: "owner" });
      await releaseChannel(ws.id, ch.id);
      const mine = await connectChannel({ workspace_id: other.id, platform: "instagram", external_id: "ACC", page_id: "ACC", name: "page", username: "page", access_token: ch.access_token } as never, ME.id);
      expect(mine).toBeTruthy();
      const now = (await rows<ChannelRow>("channels")).find((c) => c.workspace_id === other.id)!;
      world.inbox = null;
      world.threads = [{ person: P("gone"), messages: [{ id: P("G"), text: "سر", at: minutesAgo(60) }] }, { person: P("a"), messages: [{ id: P("A"), text: "عادي", at: minutesAgo(60) }] }];
      await db().from("channels").update({ messages_from: minutesAgo(600) }).eq("id", now.id);
      await syncChannel(other, (await rows<ChannelRow>("channels")).find((c) => c.id === now.id)!, Date.now() + 20_000);
      expect([await chat("gone", other.id), Boolean(await chat("a", other.id))]).toEqual([undefined, true]);
    });
  });

  describe("whose page it is", () => {
    it("a new token in the middle of a scan ends it; the new connection has to prove itself before anything is stored", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 60)]);
      inbox.before = async (kind) => { if (kind === "chat") { inbox.before = null; await world.patch("channels", ch.id, { access_token: ch.access_token + "x" }); } };
      expect(await run()).toMatchObject({ recovery: "stopped", why: "changed" });
      expect((await rows("messages")).length).toBe(1);
      expect(await run()).toMatchObject({ recovery: "compared", missing_here: 1 });
      expect((await rows("messages")).length).toBe(1);
      expect(await run()).toMatchObject({ added: 1 });
    });

    it("disconnected or moved away: nothing is read or stored, and the new workspace starts with its own switch, off", async () => {
      await proven();
      inbox.add(P("a"), [said("A", 60)]);
      const old = await live();
      const other = (await world.insert("workspaces", { slug: "other", name: "Other", brand: {} })) as unknown as WorkspaceRow;
      await world.insert("workspace_members", { workspace_id: other.id, user_id: ME.id, role: "owner" });
      const move = async () => { await releaseChannel(ws.id, ch.id); await connectChannel({ workspace_id: other.id, platform: "instagram", external_id: "ACC", page_id: "ACC", name: "page", username: "page", access_token: ch.access_token } as never, ME.id); };
      inbox.before = async (kind) => { if (kind === "chat") { inbox.before = null; await move(); } };
      expect(await run()).toMatchObject({ recovery: "stopped", why: "changed" });
      const asked = inbox.asked.list;
      expect(await run()).toEqual({ recovery: "not_connected" });
      await due();
      expect(await recoverMessages(old, { sleep: async () => {} })).toEqual({ recovery: "connection" }); // with the row from before
      const now = (await rows<ChannelRow>("channels")).find((c) => c.workspace_id === other.id && c.status === "active")!;
      expect(await recoverMessages(now)).toEqual({ recovery: "off" });
      expect([inbox.asked.list, (await rows<MessageRow>("messages")).length]).toEqual([asked, 1]);
    });

    it("the database takes nothing for another workspace, page, connection or scan", async () => {
      await proven();
      await due();
      const rev = (await live()).connection_rev!;
      const s = (await rpc("begin_recovery_scan", { p_workspace: ws.id, p_channel: ch.id, p_connection: rev, p_mode: "store", p_delay_seconds: 900, p_lease_seconds: 300 })) as { scan: string; since: string };
      const other = (await world.insert("workspaces", { slug: "other", name: "Other", brand: {} })) as unknown as WorkspaceRow;
      const page = await world.insert("channels", { workspace_id: other.id, platform: "instagram", external_id: "ACC2", page_id: "ACC2", name: "other" });
      const good = { p_workspace: ws.id, p_channel: ch.id, p_connection: rev, p_scan: s.scan, p_contact: P("a"), p_name: null, p_messages: [{ id: P("A"), direction: "in", text: "x", at: minutesAgo(60) }], p_hidden: [], p_from: s.since, p_visible_from: null, p_newer: false, p_gap: null, p_thread: "t" };
      for (const swap of [{ p_workspace: other.id }, { p_channel: page.id }, { p_workspace: other.id, p_channel: page.id }, { p_connection: Number(rev) + 1 }, { p_scan: randomUUID() }]) await expect(rpc("store_recovered_thread", { ...good, ...swap }), JSON.stringify(swap)).rejects.toMatchObject({ code: "SK004" });
      const m = good.p_messages[0];
      for (const bad of [{ ...m, at: minutesAgo(1) }, { ...m, at: minutesAgo(60 * 24 * 9) }, { ...m, direction: "up" }, { ...m, text: " " }, { ...m, id: "manual:x" }, { ...m, id: null }]) await expect(rpc("store_recovered_thread", { ...good, p_messages: [bad] })).rejects.toMatchObject({ code: "22023" });
      expect((await rows("messages")).length).toBe(1);
      expect(await rpc("store_recovered_thread", good)).toMatchObject({ added: 1 });
      // Not even when the app forgets to ask who was excluded.
      await db().from("message_recovery_exclusions").insert({ subject: createHash("sha256").update(["instagram", "ACC", P("gone")].join("\u001f")).digest("hex") });
      expect(await rpc("store_recovered_thread", { ...good, p_contact: P("gone"), p_messages: [{ ...m, id: P("G") }] })).toEqual({ excluded: 1 });
      expect(await chat("gone")).toBeUndefined();
    });

    it("two workers: one of them has the page, and one that was gone too long can't go on", async () => {
      await proven();
      for (let i = 0; i < 4; i++) inbox.add(P(`p${i}`), [said(`m${i}`, 60)]);
      await due();
      const c = await live();
      const both = await Promise.all([1, 2, 3].map(() => recoverMessages(c, { sleep: async () => {} })));
      expect(both.map((r) => r.recovery).filter((r) => r === "verified")).toHaveLength(1);
      expect(both.filter((r) => ["busy", "not_due"].includes(r.recovery))).toHaveLength(2);
      expect((await rows("messages")).length).toBe(5);
      inbox.add(P("late"), [said("late", 60)]);
      inbox.before = async (kind) => { if (kind === "chat") { inbox.before = null; await db().from("message_recovery").update({ lease_until: minutesAgo(1) }).eq("channel_id", ch.id); expect(await run()).toMatchObject({ added: 1 }); } };
      expect(await run()).toMatchObject({ recovery: "stopped", why: "changed" });
      expect((await messages("late")).length).toBe(1);
    });
  });

  describe("observed, verified, and what is missing", () => {
    it("a calm scan with nothing to compare against is observed, not verified, however often it says the same", async () => {
      await proven();
      await run();
      const first = await recovery();
      expect(first.verified_until).toBeTruthy();
      // From here on no webhook and no reply of ours is in the window.
      await db().from("message_recovery").update({ starts_at: minutesAgo(80), observed_until: minutesAgo(80), verified_from: null, verified_until: null }).eq("channel_id", ch.id);
      inbox.add(P("a"), [said("A", 60)]);
      for (let i = 0; i < 3; i++) expect((await run()).recovery).toBe("observed");
      expect(await recovery()).toMatchObject({ verified_from: null, verified_until: null, state: "working" });
      expect(Date.parse((await recovery()).observed_until!)).toBeGreaterThan(Date.now() - 16 * 60_000);
    });

    it("S1 at its worst: the same wrong list twice. What we know from elsewhere shows it, and it stays on record", async () => {
      await proven();
      await run();
      const verified = (await recovery()).verified_until;
      await db().from("message_recovery").update({ verified_until: minutesAgo(80), observed_until: minutesAgo(80) }).eq("channel_id", ch.id);
      await receive(event("a", "A", 60), "webhook");
      await receive(event("b", "B", 60), "webhook");
      inbox.add(P("a"), [said("A", 60)]); // "b" is in no list
      expect(await run()).toMatchObject({ recovery: "observed", open_gaps: 1 });
      expect(await gaps()).toMatchObject([{ subject: "", reason: "not_seen", missing: 1 }]);
      expect(Date.parse((await recovery()).verified_until!)).toBeLessThan(Date.parse(verified!));
      expect(await run()).toMatchObject({ recovery: "observed" });
      inbox.add(P("b"), [said("B", 60)]);
      expect(await run()).toMatchObject({ recovery: "verified", open_gaps: 0 });
    });

    it("S6: an empty answer, or one without anything we know, moves nothing and takes the trust away", async () => {
      for (const how of ["empty", "contradicted"]) {
        tag = randomUUID().slice(0, 8);
        await newWorld();
        world.inbox = inbox = new Inbox();
        await proven();
        const before = await recovery();
        inbox.chats = [];
        if (how === "contradicted") inbox.add(P("x"), [said("X", 60)]);
        expect(await run(), how).toMatchObject({ recovery: "not_believed" });
        expect(await recovery(), how).toMatchObject({ state: "unproven", last_error: how, observed_until: before.observed_until, verified_until: before.verified_until });
        expect(await run(), how).toMatchObject({ recovery: "compared" });
        expect((await recovery()).state, how).toBe("unproven");
      }
    });

    it("without the permission it says so, and a connection that never showed a known message is never trusted", async () => {
      await proven();
      inbox.fault = () => ({ code: 10, message: "no permission for t_123" });
      expect(await run()).toEqual({ recovery: "stopped", why: "permission" });
      expect(await recovery()).toMatchObject({ state: "blocked", last_error: "permission" });
      inbox.fault = null;
      expect(await run()).toMatchObject({ recovery: "compared", witnesses: 1 });
      expect((await recovery()).state).toBe("working");
    });

    it("ids that are not the webhook's: the chat is left alone, instead of being stored twice", async () => {
      await proven();
      await receive(event("a", "A", 60), "webhook");
      inbox.add(P("a"), [said("OTHER_ID", 60, { text: "نص A" })]);
      await run();
      expect([(await messages("a")).length, (await gaps()).map((g) => [g.subject, g.reason])]).toEqual([1, expect.arrayContaining([[P("a"), "ids_differ"]])]);
    });

    it("S4 and S5: what can't be read is on record, blocks no other chat, survives progress, and is closed only when it is there", async () => {
      await proven();
      const many = Array.from({ length: 25 }, (_, i) => said(`m${i}`, 20 + i));
      inbox.add(P("many"), many);
      inbox.add(P("bad"), [said("ok", 60), said("nobody", 50, { raw: { from: {} } })]);
      inbox.add(P("closed"), [said("c", 60)]);
      inbox.add(P("fine"), [said("f", 60)]);
      inbox.fault = (kind, _n, id) => (kind === "chat" && id === `t_${P("closed")}` ? { code: 100, message: "no" } : null);
      expect(await run()).toMatchObject({ recovery: "observed", open_gaps: 3 });
      expect((await gaps()).map((g) => [g.subject, g.reason, g.missing]).sort()).toEqual([[P("bad"), "unusable", null], [P("closed"), "unreadable", null], [P("many"), "hidden", 5]].sort());
      expect([(await messages("many")).length, (await messages("bad")).length, (await messages("fine")).length]).toEqual([20, 1, 1]);
      const observed = (await recovery()).observed_until!;
      const from = (await gaps()).find((g) => g.reason === "hidden")!.from_at;
      await run();
      expect(Date.parse((await recovery()).observed_until!)).toBeGreaterThanOrEqual(Date.parse(observed));
      expect((await gaps()).map((g) => g.tries)).toEqual([2, 2, 2]);
      expect((await gaps()).find((g) => g.reason === "hidden")!.from_at).toBe(from);
      // The rest comes another way, and the others can be read now.
      for (const m of many.slice(20)) await receive(event("many", m.id.replace(`-${tag}`, ""), 0, { createdAt: m.at }), "webhook");
      inbox.fault = null;
      inbox.of(P("bad")).messages.pop();
      expect(await run()).toMatchObject({ open_gaps: 0, recovery: "verified" });
      expect((await gaps({ all: true })).every((g) => g.resolved_at)).toBe(true);
    });

    it("S7: a long outage is one scan over seven days, and the days before them are a gap, not covered", async () => {
      await proven();
      await run();
      const start = minutesAgo(60 * 24 * 12);
      await db().from("message_recovery").update({ starts_at: start, observed_until: start, verified_from: start, verified_until: start }).eq("channel_id", ch.id);
      for (const d of [1, 3, 6]) inbox.add(P(`d${d}`), [said(`d${d}`, 60 * 24 * d)]);
      inbox.add(P("lost"), [said("lost", 60 * 24 * 9)]);
      const lists = inbox.asked.list;
      expect(await run()).toMatchObject({ added: 3 });
      expect(inbox.asked.list - lists).toBe(2);
      const g = await gaps();
      expect(g.map((x) => x.reason).sort()).toEqual(["too_old", "unverified"]);
      expect(Date.parse(g[0].from_at)).toBe(Date.parse(start));
      expect(Date.parse((await recovery()).verified_from!)).toBeGreaterThan(Date.now() - 86400_000 * 7.1);
      await run();
      expect((await gaps()).map((x) => x.reason).sort()).toEqual(["too_old", "unverified"]);
    });

    it("a long inbox is stored over several runs; coverage moves only with the last", async () => {
      await proven();
      for (let i = 0; i < 12; i++) inbox.add(P(`p${i}`), [said(`m${i}`, 60 + i)]);
      const before = (await recovery()).observed_until;
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const slow = (o: object = {}) => recoverMessages(ch, { budgetMs: 24_000, sleep: async (ms) => void vi.setSystemTime(Date.now() + ms), ...o });
        ch = await live();
        await due();
        const first = await slow();
        expect(first.recovery).toBe("paused");
        expect((await recovery()).observed_until).toBe(before);
        expect(JSON.stringify((await recovery()).progress)).not.toContain("نص");
        let r = first, n = 1;
        for (; r.recovery === "paused" && n < 20; n++) { await db().from("message_recovery").update({ next_run_at: "2020-01-01T00:00:00Z" }).eq("channel_id", ch.id); r = await slow(); }
        expect([r.recovery, n > 2]).toEqual(["verified", true]);
      } finally { vi.useRealTimers(); }
      expect([(await rows("messages")).length, (await recovery()).progress]).toEqual([13, null]);
    });
  });

  // The replies are made older by hand here, which the database refuses once it is enforced (message-lifecycle-runtime.test.ts covers the rest then).
  describe.skipIf(process.env.TEST_MESSAGE_ENFORCED)("replies nobody heard back about", () => {
    it("a message with the same words settles nothing and is merged with nothing. A person decides, and then it is shown once", async () => {
      await proven();
      await handleEvent(event("a", "A", 60));
      const [d] = (await rows<DraftRow>("drafts")).slice(-1);
      world.send = "accept_then_drop";
      const c = await chat("a");
      await expect(sendOwnerReply(ws, c.id, d.text, d.id, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_unknown" });
      world.send = "ok";
      await db().from("outbound_actions").update({ started_at: minutesAgo(31) }).eq("conversation_id", c.id);
      inbox.add(P("a"), [said("A", 60), said("OUT", 30, { fromPage: true, text: d.text })]);
      expect(await run()).toMatchObject({ added: 1 });
      await recoverSends(ws, await live());
      const action = async () => (await rows<ActionRow>("outbound_actions")).find((x) => x.conversation_id === c.id)!;
      expect(await action()).toMatchObject({ status: "unknown", external_id: null });
      expect((await chat("a")).status).toBe("needs_owner");
      await expect(sendOwnerReply(ws, c.id, "غيره", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      expect(await resolveUnknown(ws, await live(), await chat("a"), "was_sent", ME.id)).toEqual({ settled: true });
      expect([(await action()).external_id, (await messages("a")).filter((m) => m.direction === "out").length, world.sent.length]).toEqual([P("OUT"), 1, 1]);
    });

    it("two that look alike: neither is taken for it", async () => {
      await proven();
      await handleEvent(event("a", "A", 60));
      const [d] = (await rows<DraftRow>("drafts")).slice(-1), c = await chat("a");
      world.send = "drop";
      await sendOwnerReply(ws, c.id, d.text, d.id, ME.id, "owner").catch(() => {});
      await db().from("outbound_actions").update({ started_at: minutesAgo(31) }).eq("conversation_id", c.id);
      inbox.add(P("a"), [said("A", 60), said("O1", 30, { fromPage: true, text: d.text }), said("O2", 28, { fromPage: true, text: d.text })]);
      await run();
      await resolveUnknown(ws, await live(), await chat("a"), "was_sent", ME.id);
      expect((await rows<ActionRow>("outbound_actions")).find((x) => x.conversation_id === c.id)).toMatchObject({ status: "sent", external_id: null });
      expect((await messages("a")).filter((m) => m.direction === "out")).toHaveLength(3); // both, and ours as the person says
    });
  });

  it("the database fails at any one request: progress never runs ahead, nothing is lost or doubled, and the next run makes it good", async () => {
    const want = async () => ({ messages: (await rows<MessageRow>("messages")).map((m) => m.external_id!.replace(`-${tag}`, "")).sort(), chats: (await rows<ConversationRow>("conversations")).map((c) => c.status).sort(), gaps: (await gaps()).map((g) => g.reason).sort() });
    let clean: unknown = null;
    let covered = 0;
    for (let n = 0; n < 99; n++) for (const lost of [false, true]) {
      if (n === 0 && lost) continue;
      tag = randomUUID().slice(0, 8);
      await newWorld();
      world.inbox = inbox = new Inbox();
      await proven();
      for (let i = 0; i < 3; i++) inbox.add(P(`p${i}`), [said(`m${i}`, 60 + i), said(`n${i}`, 40 + i, { fromPage: i === 1 })]);
      inbox.add(P("bad"), [said("x", 50, { raw: { from: {} } })]);
      await due();
      const c = await live(), ai = await started();
      let calls = 0;
      // `lost`: it was carried out, and only the answer got lost.
      vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => {
        const mine = String(i instanceof Request ? i.url : i).includes("db.test") && ++calls === n;
        if (mine && !lost) return Response.json({ message: "down", code: "XX000" }, { status: 503 });
        const r = await world.fetch(i, init);
        return mine ? Response.json({ message: "lost", code: "XX000" }, { status: 503 }) : r;
      });
      const r = await recoverMessages(c, { sleep: async () => {} }).catch((e) => ({ recovery: `threw ${e.message}` }));
      vi.stubGlobal("fetch", (i: string | URL | Request, init?: RequestInit) => world.fetch(i, init));
      const progress = (await recovery()).observed_until;
      if (progress) expect((await rows("messages")).length, `${n} ${lost} ${r.recovery}`).toBe(7);
      await db().from("message_recovery").update({ scan_id: null, lease_until: null }).eq("channel_id", ch.id); // six minutes later
      await run();
      clean ??= await want();
      expect(await want(), `${n} ${lost}`).toEqual(clean);
      expect(await started(), `${n} ${lost}`).toEqual(ai);
      if (n > calls) { covered = calls; n = 99; break; }
    }
    expect(covered).toBeGreaterThanOrEqual(10); // every request of a whole run failed once, both ways
    expect(clean).toMatchObject({ messages: ["W1", "m0", "m1", "m2", "n0", "n1", "n2"], gaps: ["unusable"] });
  }, 240_000);
});

describe("the switch", () => {
  it("is off unless it says compare or store, and private messages have versions", async () => {
    const real = async (env: Record<string, string>) => {
      vi.resetModules();
      const old = { ...process.env };
      Object.assign(process.env, { MESSAGE_RECOVERY: "", MESSAGE_LIFECYCLE: "on", ...env });
      const { messageRecoveryMode } = await vi.importActual<typeof import("../src/config")>("../src/config");
      const m = messageRecoveryMode();
      process.env = old;
      return m;
    };
    expect(await real({})).toBe("off");
    for (const v of ["on", "true", "1", "yes", "storee"]) expect(await real({ MESSAGE_RECOVERY: v }), v).toBe("off");
    expect(await real({ MESSAGE_RECOVERY: " Compare " })).toBe("compare");
    expect(await real({ MESSAGE_RECOVERY: "store" })).toBe("store");
    expect(await real({ MESSAGE_RECOVERY: "store", MESSAGE_LIFECYCLE: "" })).toBe("off");
  });
});

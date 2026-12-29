import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIFECYCLE, minutesAgo, newWorld, world } from "./helpers/world";

const later: (() => Promise<void>)[] = [];
vi.mock("next/server", async (o) => ({ ...(await o<typeof import("next/server")>()), after: (f: () => Promise<void>) => void later.push(f) }));
vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { POST } from "../src/app/api/webhooks/meta/route";
import { processConversation, retryConversation } from "../src/lib/agent";
import { connectChannel, db, releaseChannel } from "../src/lib/db";
import { insertDraft } from "../src/lib/drafts";
import { captureWork, patchWork, reserveReply, saveApproval, saveDraft, StaleWorkError, workState, type MessageWork } from "../src/lib/message-work";
import { recoverSends, resolveUnknown, sendOnce } from "../src/lib/outbound";
import { syncChannel } from "../src/lib/sync";
import { runAgent } from "../src/modules/agent/runtime";
import { approve, resumeApproval } from "../src/modules/approvals/decisions";
import { redraft, sendOwnerReply } from "../src/modules/approvals/owner-actions";
import { putRequest } from "../src/modules/approvals/requests";
import { assist } from "../src/modules/copilot/assist";
import { applyDeletions, takeDeletion } from "../src/modules/events/deletions";
import { dispatch, handleEvent, receive, resumeEvent } from "../src/modules/events/engine";
import { tick } from "../src/modules/jobs/tick";
import { belongsTogether } from "../src/modules/tools/scope";
import { deliverNotice } from "../src/modules/notifications/owner";
import type { ActionRow, ApprovalRow, ChannelRow, ConversationRow, DraftRow, EventRow, IncomingMessage, MessageRow, WorkspaceRow } from "../src/shared/types";

/**
 * Private messages that people unsend, answer or add to while Skedix is at work, through the real webhook, agent,
 * approvals and sending. Needs a throwaway Postgres with every migration and the first two files of supabase/proposals:
 *   TEST_POSTGREST_URL=... TEST_MESSAGE_LIFECYCLE=1 npx vitest run tests/message-lifecycle-runtime.test.ts
 * With message_lifecycle_enforce.sql too, set TEST_MESSAGE_ENFORCED=1.
 */

const ME = { id: "00000000-0000-4000-8000-000000000001", role: "owner" as const };
const SECRET = "كلمة-سرية";
let ws: WorkspaceRow, ch: ChannelRow;

const rows = async <T>(t: string) => (await world.rows(t)) as unknown as T[];
const conv = async (person = "U9") => (await rows<ConversationRow>("conversations")).find((c) => c.contact_id === person && c.workspace_id === ws.id)!;
const live = async () => (await rows<ChannelRow>("channels")).find((c) => c.id === ch.id)!;
const event = (id: string, min = 1, o: Partial<IncomingMessage> & { person?: string } = {}): IncomingMessage =>
  ({ type: "message", platform: "instagram", accountId: "ACC", contactId: o.person ?? "U9", messageId: id, text: `${SECRET} ${id}`, fromPage: false, createdAt: minutesAgo(min), raw: { body: o.text ?? SECRET }, ...o }) as unknown as IncomingMessage;
const notice = (mid: string, direction: "in" | "out" = "in", contactId = "U9") => takeDeletion({ type: "message_deleted", platform: "instagram", accountId: "ACC", contactId, messageId: mid, direction, occurredAt: new Date().toISOString() });
const unsend = async (mid: string, direction: "in" | "out" = "in", contactId = "U9") => {
  await notice(mid, direction, contactId);
  return applyDeletions(Date.now() + 20_000);
};
/** Every table that may hold words, and where the marker still is. */
async function traces(marker = SECRET) {
  const found: string[] = [];
  for (const t of ["messages", "conversations", "drafts", "approval_requests", "outbound_actions", "inbound_events", "agent_executions", "tool_executions", "jobs", "action_log", "llm_calls"])
    for (const r of await world.rows(t)) for (const [k, v] of Object.entries(r)) if (JSON.stringify(v)?.includes(marker)) found.push(`${t}.${k}`);
  return [...new Set(found)].sort();
}
/** Runs `then` once, right before the first database call that matches. */
function before(match: RegExp, then: () => Promise<unknown>) {
  let done = false;
  vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => {
    if (!done && match.test(decodeURIComponent(String(i instanceof Request ? i.url : i)))) { done = true; await then(); }
    return world.fetch(i, init);
  });
  return () => done;
}
const post = async (messages: object[]) => {
  const raw = JSON.stringify({ object: "instagram", entry: [{ id: "ACC", messaging: messages }] });
  const r = await POST(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  return r.status;
};
const said = (mid: string, text: string, o: object = {}) => ({ sender: { id: "U9" }, recipient: { id: "ACC" }, timestamp: Date.now() - 1000, message: { mid, text }, ...o });
const deleted = (mid: string, o: object = {}) => ({ sender: { id: "U9" }, recipient: { id: "ACC" }, timestamp: Date.now(), message: { mid, is_deleted: true }, ...o });
const settle = async () => { while (later.length) await later.shift()!().catch(() => {}); };

async function start(o: { auto?: boolean } = {}) {
  ({ ws, ch } = await world.setup({ platform: "instagram", auto: o.auto ?? false }));
  await world.insert("workspace_members", { workspace_id: ws.id, user_id: ME.id, role: "owner" });
  world.cls = { ...world.cls, category: o.auto ? "praise" : "question" };
  world.reply = { reply: `رد فيه ${SECRET}`, confidence: 0.95 };
}

describe.skipIf(!LIFECYCLE)("private messages with versions", () => {
  beforeEach(async () => {
    for (const h of ["error", "warn", "log", "info"] as const) vi.spyOn(console, h).mockImplementation(() => {});
    later.length = 0;
    await newWorld();
  });

  describe("a deleted message gets no answer", () => {
    it("deleted before the agent starts: no model, no draft, nothing sent, also when an older message is left", async () => {
      for (const older of [false, true]) for (const auto of [true, false]) {
        await newWorld();
        await start({ auto });
        if (older) await receive(event("OLD", 5, { text: "رسالة أقدم" }), "sync", { place: { ws, channel: ch }, queue: "backlog" });
        const r = await receive(event("M"), "webhook");
        await unsend("M");
        await dispatch(r);
        expect([world.modelCalls, world.sent.length, (await rows("drafts")).length, (await rows("approval_requests")).length]).toEqual([0, 0, 0, 0]);
        expect(await conv()).toMatchObject({ status: "needs_owner", decision_reason: "message deleted; review conversation", last_message_text: older ? "رسالة أقدم" : null });
        expect(await traces()).toEqual([]);
      }
    });

    it("deleted at any step of an automatic reply before the permit: nothing is sent", async () => {
      for (const step of [/save_versioned_message_draft/, /claim_message_reply/, /permit_message_reply/]) for (const erased of [true, false]) {
        await newWorld();
        await start({ auto: true });
        const hit = before(step, () => (erased ? unsend("M") : notice("M")));
        await handleEvent(event("M"));
        expect([hit(), world.sent.length], String(step)).toEqual([true, 0]);
        if (!erased) await applyDeletions(Date.now() + 20_000);
        expect((await rows<ActionRow>("outbound_actions")).map((a) => a.status).filter((s) => s !== "failed")).toEqual([]);
        expect(await conv()).toMatchObject({ status: "needs_owner" });
        expect((await rows<DraftRow>("drafts")).filter((d) => d.status === "pending" || d.text)).toEqual([]);
      }
    });

    it("deleted while the platform has the reply: the fact is kept, the words are not", async () => {
      await start({ auto: true });
      world.onMeta = async (p) => { if (/messages/.test(p)) { world.onMeta = null; await unsend("M"); } };
      await handleEvent(event("M"));
      const [a] = await rows<ActionRow>("outbound_actions");
      expect([world.sent.length, a.status, a.text, Boolean(a.external_id), Boolean(a.finalized_at)]).toEqual([1, "sent", "", true, true]);
      expect(await traces(world.sent[0].text)).toEqual([]);
      expect(await traces()).toEqual([]);
      expect(await recoverSends(ws, await live())).toBe(0); // nothing is brought back later
      expect(await traces(world.sent[0].text)).toEqual([]);
    });

    it("deleted while the model thinks, or before its draft is saved: the answer is thrown away", async () => {
      for (const call of [1, 2]) {
        await newWorld();
        await start();
        let n = 0;
        world.onModel = async () => { if (++n === call) await unsend("M"); };
        await handleEvent(event("M"));
        expect([world.modelCalls, await traces(), (await conv()).classification, (await conv()).status]).toEqual([call, [], null, "needs_owner"]);
      }
      await newWorld();
      await start();
      before(/save_versioned_message_draft/, () => unsend("M"));
      await handleEvent(event("M"));
      expect(await traces()).toEqual([]);
      expect(await rows("drafts")).toEqual([]);
    });

    it("a notice, or another message, while the model thinks: it isn't asked again about the old one", async () => {
      for (const what of ["notice", "newer"] as const) {
        await newWorld();
        await start();
        world.onModel = async () => { world.onModel = null; await (what === "notice" ? notice("M") : receive(event("N", 0, { text: "كمان" }), "webhook")); };
        expect(await handleEvent(event("M")), what).toMatchObject({ status: "superseded" });
        expect([world.modelCalls, (await conv()).classification, (await rows("drafts")).length], what).toEqual([1, null, 0]);
      }
    });

    it("a retry, a person's request and the copilot ask no model about it", async () => {
      await start();
      await handleEvent(event("M"));
      const c = await conv(), [m] = await rows<MessageRow>("messages");
      await unsend("M");
      const n = world.modelCalls;
      expect(await processConversation(ws, await live(), c, m)).toEqual({ status: "superseded" });
      await db().from("conversations").update({ status: "error" }).eq("id", c.id);
      expect(await retryConversation(ws, c.id, m.id)).toBe("there is a newer message");
      for (const ask of [() => redraft(ws, c.id), () => assist(ws, c.id, ME.id), () => sendOwnerReply(ws, c.id, "رد", undefined, ME.id, "owner")]) await expect(ask()).rejects.toMatchObject({ errorCode: "nothing_to_answer" });
      expect([world.modelCalls - n, world.sent.length]).toEqual([0, 0]);
    });

    it("the owner is not told what it said", async () => {
      await start();
      await handleEvent(event("M"));
      const to = { ...ws, telegram_chat_id: "1" } as WorkspaceRow, about = { about: "needs_owner" as const, conversationId: (await conv()).id };
      expect(await deliverNotice(to, about)).toBe("delivered");
      await notice("M"); // not erased yet
      expect(await deliverNotice(to, about)).toBe("nothing to tell");
      await applyDeletions(Date.now() + 20_000);
      expect(await deliverNotice(to, about)).toBe("nothing to tell");
      expect(world.telegram).toHaveLength(1);
    });
  });

  describe("what is left of it", () => {
    it("nothing, in any table: the message, its drafts and requests, refused and replaced ones too", async () => {
      await start();
      await handleEvent(event("M"));
      await redraft(ws, (await conv()).id);
      const [a] = (await rows<ApprovalRow>("approval_requests")).filter((x) => x.status === "pending");
      expect(await traces()).toContain("drafts.text");
      await resumeApproval(ws, a.id);
      await unsend("M");
      expect(await traces()).toEqual([]);
      // Again, and a late copy: the same.
      expect(await unsend("M")).toEqual({ applied: 0, failed: 0 });
      expect(await handleEvent(event("M"))).toEqual({ skipped: "deleted" });
      expect(await traces()).toEqual([]);
    });

    it("a reply of ours that is unsent: its words go everywhere, who did what stays", async () => {
      await start();
      await handleEvent(event("M", 1, { text: "سؤال" }));
      world.reply = { reply: "x", confidence: 0.9 };
      const [d] = await rows<DraftRow>("drafts");
      await sendOwnerReply(ws, (await conv()).id, d.text, d.id, ME.id, "owner");
      await world.insert("action_log", { brand_id: "shop", workspace_id: ws.id, kind: "assigned", ref_id: (await conv()).id, detail: { to: "X" } });
      await unsend(world.sent[0].id, "out");
      expect(await traces()).toEqual([]);
      const log = await rows<{ kind: string; detail: Record<string, unknown> }>("action_log");
      expect(log.find((l) => l.kind === "owner_reply")!.detail).toMatchObject({ actor: ME.id, redacted: true });
      expect(log.find((l) => l.kind === "assigned")!.detail).toEqual({ to: "X" });
      expect((await rows<ApprovalRow>("approval_requests"))[0]).toMatchObject({ status: "executed", content: null });
      expect((await rows<ActionRow>("outbound_actions"))[0]).toMatchObject({ status: "sent", text: "" });
    });

    it("an old message deleted while a newer one waits: the newer one stays, its draft must be written again", async () => {
      await start();
      await handleEvent(event("OLD", 5));
      await handleEvent(event("NEW", 1, { text: "الجديدة" }));
      await unsend("OLD");
      expect(await conv()).toMatchObject({ last_message_text: "الجديدة", status: "needs_owner" });
      world.reply = { reply: "رد جديد", confidence: 0.9 };
      expect(await redraft(ws, (await conv()).id)).toMatchObject({ status: "pending_approval" });
      expect(world.prompts.slice(-2).some((p) => p.includes(SECRET))).toBe(false);
      const [d] = (await rows<DraftRow>("drafts")).filter((x) => x.status === "pending");
      expect(await sendOwnerReply(ws, (await conv()).id, d.text, d.id, ME.id, "owner")).toMatchObject({ ok: true });
    });
  });

  describe("notices", () => {
    it("through the signed webhook: on record before the 200, erased after it, and a copy sent again changes nothing", async () => {
      await start();
      expect(await post([said("M", SECRET)])).toBe(200);
      await settle();
      const ai = world.modelCalls;
      expect(await post([deleted("M")])).toBe(200);
      expect((await db().from("pending_message_deletions").select("external_id")).data!.length).toBe(1);
      await settle();
      expect(await traces()).toEqual([]);
      expect(await post([said("M", SECRET)])).toBe(200);
      expect(await post([deleted("LATE")])).toBe(200);
      await settle();
      expect(await post([said("LATE", SECRET)])).toBe(200);
      await settle();
      expect([world.modelCalls, world.sent.length, (await rows("jobs")).length, await traces()]).toEqual([ai, 0, 0, []]);
    });

    it("the message and its deletion in one call: nothing is asked or sent", async () => {
      await start({ auto: true });
      expect(await post([said("M", SECRET), deleted("M")])).toBe(200);
      await settle();
      expect([world.modelCalls, world.sent.length, await traces()]).toEqual([0, 0, []]);
    });

    it("the database is down: Meta is asked to send it again. Unreadable ones are refused, on record, without their words", async () => {
      await start();
      world.dbFault = (r) => /register_page/.test(r.path);
      expect(await post([deleted("M")])).toBe(500);
      world.dbFault = null;
      expect(await post([deleted("M", { timestamp: "junk" })])).toBe(200);
      expect(await post([deleted("M", { sender: { id: "ACC" } })])).toBe(200);
      const log = await rows<{ kind: string; detail: object }>("action_log");
      expect(log.map((l) => [l.kind, l.detail])).toEqual([["message_deletion_refused", { why: "unreadable: time" }], ["message_deletion_refused", { why: "unreadable: identity" }]]);
    });

    it("one that can't be erased waits, holds back only its own chat, is tried again by the scheduler, and is never given up", async () => {
      await start();
      await handleEvent(event("M"));
      await handleEvent(event("OTHER", 1, { person: "U2", text: "سؤال تاني" }));
      let broken = true;
      world.dbFault = (r) => broken && /apply_message_deletion/.test(r.path) && "XX000";
      expect(await unsend("M")).toEqual({ applied: 0, failed: 1 });
      expect(await applyDeletions(Date.now() + 20_000)).toEqual({ applied: 0, failed: 0 }); // not before its time
      const c = await conv(), other = await conv("U2"), msgs = await rows<MessageRow>("messages");
      const stateOf = async (x: ConversationRow) => { const r = await captureWork(await live(), x, msgs.find((m) => m.conversation_id === x.id)!, { follow: true }); return "state" in r ? r.state : "ready"; };
      expect([await stateOf(c), await stateOf(other)]).toEqual(["deleted", "ready"]);
      await db().from("pending_message_deletions").update({ next_attempt_at: minutesAgo(1) }).eq("channel_id", ch.id);
      broken = false;
      await tick(Date.now() + 9_000);
      expect((await traces()).filter((t) => t.startsWith("messages"))).toEqual([]);
      expect((await rows<MessageRow>("messages")).find((m) => m.external_id === "M")).toMatchObject({ text: "" });
    });

    it("the page was disconnected, refused or connected again: erased all the same", async () => {
      for (const how of ["disconnected", "error", "token"] as const) {
        await newWorld();
        await start();
        await handleEvent(event("M"));
        if (how === "disconnected") await releaseChannel(ws.id, ch.id);
        else await db().from("channels").update(how === "error" ? { status: "error" } : { access_token: "other" }).eq("id", ch.id);
        expect(await unsend("M"), how).toEqual({ applied: 1, failed: 0 });
        expect(await traces(), how).toEqual([]);
      }
    });

    it("the page went to another workspace: the old copy is reported, not touched, unless that was decided", async () => {
      await start();
      await handleEvent(event("M"));
      await releaseChannel(ws.id, ch.id);
      const b = (await world.insert("workspaces", { slug: "other", name: "B", brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;
      await connectChannel({ workspace_id: b.id, platform: "instagram", external_id: "ACC", page_id: "ACC", name: "page", username: "page", access_token: "t" } as never, ME.id);
      const r = await notice("M");
      expect([r.channels.length, r.refused]).toEqual([1, 1]);
      await applyDeletions(Date.now() + 20_000);
      expect(await traces()).toContain("messages.text");
      const prior = await db().rpc("register_page_message_deletion", { p_platform: "instagram", p_account: "ACC", p_mid: "M", p_contact: "U9", p_direction: "in", p_at: new Date().toISOString(), p_prior: true });
      expect((prior.data as { result: string }[]).map((x) => x.result).sort()).toEqual(["already_applied", "registered"]);
      await applyDeletions(Date.now() + 20_000);
      expect(await traces()).toEqual([]);
    });
  });

  describe("one reply for what was read", () => {
    it("the person writes again while a reply is prepared: the old one is dropped, the new message gets its own", async () => {
      await start({ auto: true });
      const hit = before(/permit_message_reply/, () => handleEvent(event("SECOND", 0, { text: "تاني" })));
      await handleEvent(event("M", 1, { text: "أول" }));
      expect(hit()).toBe(true);
      const sent = (await rows<ActionRow>("outbound_actions")).filter((a) => a.status === "sent");
      const second = (await rows<MessageRow>("messages")).find((m) => m.external_id === "SECOND")!;
      expect(sent.map((a) => a.message_id)).toEqual([second.id]);
      expect(world.sent).toHaveLength(1);
    });

    it("an echo, a new message or a new token before the outcome is written: a normal send keeps its words", async () => {
      for (const how of ["echo", "again", "token", "elsewhere"] as const) {
        await newWorld();
        await start();
        await handleEvent(event("M", 2, { text: "سؤال" }));
        const [d] = await rows<DraftRow>("drafts");
        before(/record_versioned_message_outcome/, async () => {
          if (how === "echo") await handleEvent(event(world.sent[0].id, 0, { text: d.text, fromPage: true }));
          if (how === "again") await receive(event("N", 0, { text: "كمان" }), "webhook");
          if (how === "token") await db().from("channels").update({ access_token: "new" }).eq("id", ch.id);
          if (how === "elsewhere") await notice("X", "in", "U2");
        });
        expect(await sendOwnerReply(ws, (await conv()).id, d.text, d.id, ME.id, "owner"), how).toMatchObject({ ok: true });
        expect((await rows<ActionRow>("outbound_actions"))[0], how).toMatchObject({ status: "sent", text: d.text });
        expect((await rows<DraftRow>("drafts"))[0], how).toMatchObject({ status: "sent", final_text: d.text });
        expect((await rows<ApprovalRow>("approval_requests"))[0], how).toMatchObject({ status: "executed", content: d.text });
        expect((await conv()).status, how).toBe(how === "again" ? "new" : "replied");
        expect((await rows<MessageRow>("messages")).filter((m) => m.direction === "out"), how).toHaveLength(1);
      }
    });

    it("nothing answers twice by itself; a person may write again, once for the same words", async () => {
      await start({ auto: true });
      await handleEvent(event("M", 1, { text: "جميل" }));
      expect([world.sent.length, (await conv()).status]).toEqual([1, "auto_replied"]);
      const c = await conv(), m = (await rows<MessageRow>("messages")).find((x) => x.external_id === "M")!, page = await live();
      expect(await captureWork(page, c, m)).toEqual({ state: "answered" });
      const w = await captureWork(page, c, m, { follow: true });
      if ("state" in w) throw new Error(w.state);
      await expect(reserveReply(w.work, { kind: "auto_reply", key: "other", text: "x" })).rejects.toThrow("invalid reply reservation");
      expect(await sendOwnerReply(ws, c.id, "وكمان", undefined, ME.id, "owner")).toMatchObject({ ok: true });
      await expect(sendOwnerReply(ws, c.id, "وكمان", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "already_sent" });
      expect(world.sent).toHaveLength(2);
      const both = await Promise.allSettled([1, 2, 3].map((n) => sendOwnerReply(ws, c.id, `مرة ${n}`, undefined, ME.id, "owner")));
      expect(both.filter((x) => x.status === "fulfilled").length).toBe(world.sent.length - 2);
      expect(world.sent.length).toBe(3);
    });

    it("an approval covers its own words, in its own context, while it holds", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [a] = await rows<ApprovalRow>("approval_requests"), [d] = await rows<DraftRow>("drafts"), c = await conv(), m = (await rows<MessageRow>("messages"))[0];
      const w = await captureWork(await live(), c, m, { follow: true });
      if ("state" in w) throw new Error(w.state);
      const reserve = (text: string, o = {}) => reserveReply(w.work, { kind: "owner_reply", key: `k${Math.random()}`, text, draftId: d.id, approvedBy: ME.id, approvalId: a.id, ...o });
      expect(await reserve(d.text)).toBeNull(); // nobody approved it yet
      await db().from("approval_requests").update({ status: "approved", decided_by: ME.id, execution_started_at: new Date().toISOString() }).eq("id", a.id);
      expect(await reserve("كلام تاني")).toBeNull();
      expect(await reserve(d.text, { approvalId: null })).toBeNull(); // in nobody's name
      await db().from("approval_requests").update({ status: "cancelled" }).eq("id", a.id);
      expect(await reserve(d.text)).toBeNull();
      expect(world.sent).toHaveLength(0);
    });

    it("approving: sent once; after the person wrote again it is cancelled", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      let [a] = await rows<ApprovalRow>("approval_requests");
      expect(await approve(ws, a.id, a.fingerprint, ME)).toMatchObject({ status: "executed" });
      expect([world.sent.length, (await conv()).status]).toEqual([1, "replied"]);
      await newWorld();
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      [a] = await rows<ApprovalRow>("approval_requests");
      await receive(event("N", 1, { text: "كمان" }), "webhook");
      expect(await approve(ws, a.id, a.fingerprint, ME)).toMatchObject({ status: "cancelled" });
      expect(world.sent).toHaveLength(0);
    });

    it("the platform said no: the words stay, and the same draft can be sent again", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [d] = await rows<DraftRow>("drafts"), c = await conv();
      world.send = "reject";
      await expect(sendOwnerReply(ws, c.id, "معدّل", d.id, ME.id, "owner")).rejects.toThrow();
      expect((await rows<DraftRow>("drafts"))[0]).toMatchObject({ status: "pending", final_text: "معدّل" });
      world.send = "ok";
      expect(await sendOwnerReply(ws, c.id, "معدّل", d.id, ME.id, "owner")).toMatchObject({ ok: true });
      expect((await rows<ActionRow>("outbound_actions")).map((a) => [a.status, a.attempts, a.text])).toEqual([["sent", 2, "معدّل"]]);
    });

    it("an old message that arrives after the answer opens nothing: no agent, now or later, and it shows as unread", async () => {
      await start({ auto: true });
      await handleEvent(event("ANSWER", 5, { fromPage: true, text: "رد من التليفون" }));
      await handleEvent(event("LATE", 10, { text: "قديمة" }));
      expect([world.modelCalls, world.sent.length]).toEqual([0, 0]);
      await syncChannel(ws, await live(), Date.now() + 20_000);
      expect([world.modelCalls, world.sent.length, (await rows("drafts")).length]).toEqual([0, 0, 0]);
      expect(await conv()).toMatchObject({ status: "replied", unread: true, last_message_text: "رد من التليفون" });
      expect((await rows<EventRow>("inbound_events")).find((e) => e.external_id === "LATE")).toMatchObject({ status: "processed", result: "arrived late" });
      // And an old answer of ours doesn't close a chat that waits.
      await handleEvent(event("NEW", 1, { text: "جديدة" }));
      await handleEvent(event("OLDER_ANSWER", 20, { fromPage: true, text: "أقدم" }));
      expect((await conv()).status).not.toBe("replied");
    });
  });

  describe("replies nobody heard back about", () => {
    const lost = async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [d] = await rows<DraftRow>("drafts");
      world.send = "accept_then_drop";
      await expect(sendOwnerReply(ws, (await conv()).id, d.text, d.id, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_unknown" });
      world.send = "ok";
      return d;
    };

    it("stay blocked, also when the same words turn up: only a person says that it was this one", async () => {
      const d = await lost();
      expect(await conv()).toMatchObject({ status: "needs_owner", decision_reason: "send: outcome unknown" });
      await expect(sendOwnerReply(ws, (await conv()).id, "غيره", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      await handleEvent(event(world.sent[0].id, 0, { fromPage: true, text: d.text }));
      await recoverSends(ws, await live());
      expect((await rows<ActionRow>("outbound_actions"))[0]).toMatchObject({ status: "unknown", external_id: null });
      expect(await resolveUnknown(ws, await live(), await conv(), "check", ME.id)).toEqual({ settled: false, seen: true });
      await expect(sendOwnerReply(ws, (await conv()).id, "غيره", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      expect(await resolveUnknown(ws, await live(), await conv(), "was_sent", ME.id)).toEqual({ settled: true });
      expect((await rows<ActionRow>("outbound_actions"))[0]).toMatchObject({ status: "sent", external_id: world.sent[0].id, resolved_by: ME.id });
      expect([(await conv()).status, (await rows<DraftRow>("drafts"))[0].status, (await rows<ApprovalRow>("approval_requests"))[0].status]).toEqual(["replied", "sent", "executed"]);
      expect((await rows<MessageRow>("messages")).filter((m) => m.direction === "out")).toHaveLength(1);
    });

    it("or a person says what happened", async () => {
      for (const how of ["was_sent", "not_sent"] as const) {
        await newWorld();
        await lost();
        expect(await resolveUnknown(ws, await live(), await conv(), how, ME.id)).toEqual({ settled: true });
        expect([(await rows<ActionRow>("outbound_actions"))[0].status, (await conv()).status]).toEqual(how === "was_sent" ? ["sent", "replied"] : ["failed", "pending_approval"]);
        expect(world.sent).toHaveLength(1);
      }
    });

    it("erased meanwhile: no guess is made from empty words, a person settles it, and the words don't come back", async () => {
      await lost();
      await unsend("M");
      expect(await recoverSends(ws, await live())).toBe(0);
      await handleEvent(event("EMPTY", 0, { fromPage: true, text: "(صورة أو ملف مرفق)" }));
      expect((await rows<ActionRow>("outbound_actions"))[0]).toMatchObject({ status: "unknown", text: "" });
      expect(await resolveUnknown(ws, await live(), await conv(), "was_sent", ME.id)).toEqual({ settled: true });
      expect(await traces()).toEqual([]);
    });

    it("a run cut off before the permit is given back, one cut off after it is unknown", async () => {
      for (const permitted of [false, true]) {
        await newWorld();
        await start();
        await handleEvent(event("M", 2, { text: "سؤال" }));
        const w = await captureWork(await live(), await conv(), (await rows<MessageRow>("messages"))[0], { follow: true });
        if ("state" in w) throw new Error(w.state);
        const a = (await reserveReply(w.work, { kind: "owner_reply", key: "cut", text: "رد", actor: ME.id, approvedBy: ME.id }))!;
        if (permitted) expect((await db().rpc("permit_message_reply", { p_workspace: ws.id, p_channel: ch.id, p_action: a.id })).data).toBe(true);
        world.dbFault = null;
        vi.useFakeTimers({ now: Date.now() + 7 * 60_000, toFake: ["Date"] });
        await recoverSends(ws, await live()).finally(() => vi.useRealTimers());
        expect((await rows<ActionRow>("outbound_actions"))[0].status).toBe(permitted ? "unknown" : "failed");
        expect(world.sent).toHaveLength(0);
      }
    });
  });

  describe("trouble with the database", () => {
    it("SK004 while storing: looked up again, tried once more, then a limited number of times", async () => {
      await start();
      let n = 0;
      world.dbFault = (r) => /record_(versioned_)?inbound_message/.test(r.path) && n++ < 1 && "SK004";
      await handleEvent(event("M"));
      expect((await rows<EventRow>("inbound_events"))[0].status).toBe("processed");
      await newWorld();
      await start();
      world.dbFault = (r) => /record_(versioned_)?inbound_message/.test(r.path) && "SK004";
      await expect(receive(event("M"), "webhook")).rejects.toThrow();
      expect((await rows<EventRow>("inbound_events"))[0]).toMatchObject({ status: "failed", retryable: true });
      expect((await rows("jobs")).length).toBe(1);
      for (let i = 0; i < 8; i++) {
        const [e] = await rows<EventRow>("inbound_events");
        await world.patch("inbound_events", e.id, { next_attempt_at: minutesAgo(1), claimed_until: null });
        await resumeEvent(ws, e.id).catch(() => {});
      }
      expect((await rows<EventRow>("inbound_events"))[0]).toMatchObject({ status: "failed", retryable: false, attempts: 6 });
    });

    it("the outcome can't be written: the reply counts as sent, and the next sync asks a person", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [d] = await rows<DraftRow>("drafts");
      world.dbFault = (r) => /record_versioned_message_outcome/.test(r.path);
      expect(await sendOwnerReply(ws, (await conv()).id, d.text, d.id, ME.id, "owner")).toMatchObject({ ok: true });
      world.dbFault = null;
      vi.useFakeTimers({ now: Date.now() + 7 * 60_000, toFake: ["Date"] });
      await recoverSends(ws, await live()).finally(() => vi.useRealTimers());
      expect([(await rows<ActionRow>("outbound_actions"))[0].status, world.sent.length]).toEqual(["unknown", 1]);
    });
  });

  describe("work is only good for what it was read from", () => {
    const capture = async (follow = false) => {
      const c = await conv(), m = (await rows<MessageRow>("messages")).find((x) => x.conversation_id === c.id && x.direction === "in")!;
      const w = await captureWork(await live(), c, m, { follow });
      if ("state" in w) throw new Error(w.state);
      return { c, m, work: w.work };
    };

    it("a change to the chat is refused after any change to what it was read from, and leaves the chat as it is", async () => {
      const changes: Record<string, () => Promise<unknown>> = {
        "connected again": () => world.patch("channels", ch.id, { access_token: "another" }),
        disconnected: () => world.patch("channels", ch.id, { status: "disconnected" }),
        "deletion on record": () => notice("M"),
        "deletion of an older message on record": () => notice("OLD"),
        deleted: () => unsend("M"),
        "new message": () => receive(event("N", 0), "webhook"),
      };
      for (const [name, change] of Object.entries(changes)) for (const follow of [false, true]) {
        await newWorld();
        await start();
        await receive(event("OLD", 9, { text: "قبلها" }), "webhook");
        await receive(event("M", 2, { text: "سؤال" }), "webhook");
        const c = await conv(), m = (await rows<MessageRow>("messages")).find((x) => x.external_id === "M")!;
        const w = await captureWork(await live(), c, m, { follow });
        if ("state" in w) throw new Error(w.state);
        expect(await patchWork(w.work, { category: "question" }), name).toBe(true);
        await change();
        const now = await conv();
        for (const patch of [{ status: "needs_owner", decision_reason: "stale" }, { category: "spam" }, { status: "error", error: "stale" }] as const) expect(await patchWork(w.work, patch), `${name} ${follow}`).toBe(false);
        expect(await conv(), name).toEqual(now);
      }
    });

    it("a chat that was closed meanwhile keeps its status, but may still learn what the message was", async () => {
      await start();
      await receive(event("M", 2, { text: "سؤال" }), "webhook");
      const { work } = await capture();
      await world.patch("conversations", work.conversationId, { status: "done" });
      expect(await patchWork(work, { status: "needs_owner" })).toBe(false);
      expect(await patchWork(work, { category: "question", error: null })).toBe(true);
      expect(await conv()).toMatchObject({ status: "done", category: "question", error: null });
      await expect(patchWork(work, { last_message_text: "x" } as never)).rejects.toThrow();
      await receive(event("N", 0), "webhook");
      expect(await patchWork(work, { category: "spam" })).toBe(false);
    });

    /** A second workspace with a page of its own, and a second chat on the first page. */
    const elsewhere = async () => {
      await start({ auto: true });
      await receive(event("M", 2, { text: "سؤال" }), "webhook");
      await receive(event("B", 2, { text: "غيره", person: "U8" }), "webhook");
      const wsB = (await world.insert("workspaces", { slug: "other", name: "Other", brand: {} })) as unknown as WorkspaceRow;
      const chB = (await world.insert("channels", { workspace_id: wsB.id, platform: "instagram", external_id: "ACC2", page_id: "ACC2", name: "other", access_token: ch.access_token })) as unknown as ChannelRow;
      return { ...(await capture()), wsB, chB, otherConv: await conv("U8"), otherMsg: (await rows<MessageRow>("messages")).find((x) => x.external_id === "B")! };
    };
    const untouched = async () => expect([world.sent.length, world.modelCalls, (await rows("drafts")).length, (await rows("approval_requests")).length, (await rows("outbound_actions")).length, (await conv()).category]).toEqual([0, 0, 0, 0, 0, null]);

    it("the database refuses it with one id of another workspace, channel, conversation or message", async () => {
      const { work, wsB, chB, otherConv, otherMsg } = await elsewhere();
      const swaps: Partial<MessageWork>[] = [
        { workspaceId: wsB.id }, { channelId: chB.id }, { workspaceId: wsB.id, channelId: chB.id }, { conversationId: otherConv.id }, { messageId: otherMsg.id }, { connection: String(Number(work.connection) + 1) },
      ];
      for (const swap of swaps) {
        const w = { ...work, ...swap }, name = Object.keys(swap).join();
        expect(await workState(w), name).not.toBe("ready");
        expect(await patchWork(w, { category: "spam" }), name).toBe(false);
        expect(await reserveReply(w, { kind: "auto_reply", key: "k", text: "x" }), name).toBeNull();
        await expect(saveDraft(w, { text: "x", model: "m", confidence: 1 }), name).rejects.toBeInstanceOf(StaleWorkError);
        await expect(saveApproval(w, null, { input: {}, expires_at: minutesAgo(-60) }), name).rejects.toBeInstanceOf(StaleWorkError);
      }
      await untouched();
      expect((await conv("U8")).category).toBeNull();
    });

    it("the code refuses good work that comes with something else than it was read from: nothing is saved or sent", async () => {
      const { c, m, work, wsB, chB, otherConv, otherMsg } = await elsewhere();
      const channel = await live();
      const at = { ws, channel, conv: c, target: m };
      const wrong = {
        workspace: { ...at, ws: wsB }, channel: { ...at, channel: chB }, "an older token": { ...at, channel: { ...channel, connection_rev: Number(work.connection) + 1 } as ChannelRow },
        conversation: { ...at, conv: otherConv }, message: { ...at, target: otherMsg }, "no message": { ...at, target: null },
      };
      for (const [name, x] of Object.entries(wrong)) await expect.soft(sendOnce({ ...x, work, kind: "auto_reply", key: `k-${name}`, text: "x" }), name).rejects.toThrow("read from another place");
      await expect.soft(insertDraft(otherConv, m.id, { text: "x", model: "m", confidence: 1 }, work)).rejects.toThrow("read from another place");
      await expect.soft(insertDraft(c, otherMsg.id, { text: "x", model: "m", confidence: 1 }, work)).rejects.toThrow("read from another place");
      const place = { ws, channel, conv: c, msg: m, work };
      const ask = { tool: "t", input: {}, content: null, reason: "r", risk: { level: "low" as const, reasons: [] }, permissions: [] };
      for (const x of [{ ...place, conv: otherConv }, { ...place, msg: otherMsg }, { ...place, channel: chB }, { ...place, ws: wsB }]) await expect.soft(putRequest(x, ask)).rejects.toThrow("read from another place");
      const elsewherePlace = { ...place, conv: otherConv, msg: otherMsg }; // a good place, but not the one the work is about
      expect.soft(belongsTogether(elsewherePlace)).toBe(false);
      await expect.soft(runAgent({ type: "answer_message", ...elsewherePlace, draftOnly: true, ownerActed: async () => false })).rejects.toThrow("belong together");
      expect(belongsTogether(place)).toBe(true);
      await untouched();
    });
  });

  describe("the database fails right after the platform took the reply", () => {
    /** Everything the database is asked from the moment the platform has the reply, until `back`. */
    const failsAfterSend = (match: RegExp = /./) => { let n = 0; world.dbFault = (r) => world.sent.length > 0 && match.test(r.path) && ++n > 0; return () => { world.dbFault = null; return n; }; };
    const later7 = async (fn: () => Promise<unknown>) => {
      vi.useFakeTimers({ now: Date.now() + 7 * 60_000, toFake: ["Date"] });
      try { return await fn(); } finally { vi.useRealTimers(); }
    };
    const one = async () => { const all = await rows<ActionRow>("outbound_actions"); expect(all.length).toBe(1); return all[0]; };
    /** The next sync asks a person, who says that it arrived. */
    const confirmed = async () => {
      await later7(async () => recoverSends(ws, await live()));
      expect([(await one()).status, (await conv()).status]).toEqual(["unknown", "needs_owner"]);
      expect(await resolveUnknown(ws, await live(), await conv(), "was_sent", ME.id)).toEqual({ settled: true });
    };
    const done = async (as: "replied" | "auto_replied") => {
      expect((await one()).status).toBe("sent");
      expect((await one()).finalized_at).toBeTruthy();
      expect((await rows<MessageRow>("messages")).filter((m) => m.direction === "out")).toHaveLength(1);
      expect((await rows<DraftRow>("drafts")).map((d) => d.status)).toEqual(["sent"]);
      expect((await conv()).status).toBe(as);
      expect(world.sent).toHaveLength(1);
    };

    it("an automatic reply: the event, the queue and a person all find it on its way, and it is settled later", async () => {
      await start({ auto: true });
      const back = failsAfterSend();
      await handleEvent(event("M")).catch(() => {});
      expect([world.sent.length, back() > 0]).toEqual([1, true]);
      expect((await one()).status).toBe("sending");
      expect((await one()).dispatch_started_at).toBeTruthy();

      const [e] = await rows<EventRow>("inbound_events");
      await world.patch("inbound_events", e.id, { next_attempt_at: minutesAgo(1), claimed_until: null });
      await world.patch("messages", (await rows<MessageRow>("messages"))[0].id, { claimed_until: null }).catch(() => {});
      await resumeEvent(ws, e.id).catch(() => {});
      await processConversation(ws, await live(), await conv(), (await rows<MessageRow>("messages"))[0]).catch(() => {});
      await expect(sendOwnerReply(ws, (await conv()).id, "رد تاني", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      await recoverSends(ws, await live());
      expect([world.sent.length, (await one()).status]).toEqual([1, "sending"]);

      await confirmed();
      await done("auto_replied");
      await later7(async () => recoverSends(ws, await live()));
      await done("auto_replied");
    });

    it("a person's reply: they are told it was sent; pressing again, here or on the request, sends nothing", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [d] = await rows<DraftRow>("drafts"), [a] = await rows<ApprovalRow>("approval_requests"), c = await conv();
      const back = failsAfterSend();
      expect(await sendOwnerReply(ws, c.id, d.text, d.id, ME.id, "owner")).toMatchObject({ ok: true, id: world.sent[0].id });
      expect(back()).toBeGreaterThan(0);
      await expect(sendOwnerReply(ws, c.id, d.text, d.id, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      await approve(ws, a.id, a.fingerprint, ME).catch(() => {});
      await resumeApproval(ws, a.id).catch(() => {});
      expect(world.sent).toHaveLength(1);
      await confirmed();
      await done("replied");
      expect((await rows<ApprovalRow>("approval_requests"))[0].status).toBe("executed");
    });

    it("an approved request: the same", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [a] = await rows<ApprovalRow>("approval_requests");
      const back = failsAfterSend();
      await approve(ws, a.id, a.fingerprint, ME).catch(() => {});
      expect([world.sent.length, back() > 0]).toEqual([1, true]);
      await approve(ws, a.id, a.fingerprint, ME).catch(() => {});
      await resumeApproval(ws, a.id).catch(() => {});
      expect(world.sent).toHaveLength(1);
      await confirmed();
      await done("replied");
      expect((await rows<ApprovalRow>("approval_requests"))[0].status).toBe("executed");
    });

    it("it was written down, only the answer was lost: nothing is left to do", async () => {
      await start({ auto: true });
      vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => {
        const r = await world.fetch(i, init);
        return /record_versioned_message_outcome/.test(String(i instanceof Request ? i.url : i)) ? Response.json({ message: "lost", code: "XX000" }, { status: 503 }) : r;
      });
      await handleEvent(event("M"));
      await done("auto_replied");
    });

    it("the echo arrives first, and the platform can't be read: a person confirms it, and it is shown once under its own id", async () => {
      await start({ auto: true });
      const back = failsAfterSend();
      await handleEvent(event("M")).catch(() => {});
      back();
      await handleEvent(event(world.sent[0].id, 0, { fromPage: true, text: world.sent[0].text }));
      world.readable = false;
      await confirmed();
      expect((await one()).external_id).toBe(world.sent[0].id);
      await done("auto_replied");
    });

    it("no echo and nothing to read: it stays blocked until a person says what happened, and is never sent again", async () => {
      await start({ auto: true });
      const back = failsAfterSend();
      await handleEvent(event("M")).catch(() => {});
      back();
      world.readable = false;
      await later7(async () => recoverSends(ws, await live()));
      expect([(await one()).status, (await conv()).status]).toEqual(["unknown", "needs_owner"]);
      await processConversation(ws, await live(), await conv(), (await rows<MessageRow>("messages"))[0]).catch(() => {});
      await expect(sendOwnerReply(ws, (await conv()).id, "رد تاني", undefined, ME.id, "owner")).rejects.toMatchObject({ errorCode: "send_in_progress" });
      expect(await resolveUnknown(ws, await live(), await conv(), "was_sent", ME.id)).toEqual({ settled: true });
      expect([(await one()).status, world.sent.length]).toEqual(["sent", 1]);
    });
  });

  describe("no way around", () => {
    it("the code refuses private work without its version", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const c = await conv(), target = (await rows<MessageRow>("messages"))[0];
      await expect(sendOnce({ ws, channel: await live(), conv: c, target, kind: "auto_reply", key: "x", text: "x" })).rejects.toThrow("needs the work");
      const w = await captureWork(await live(), c, target);
      if ("state" in w) throw new Error(w.state);
      await receive(event("N", 1), "webhook");
      expect(await workState(w.work)).toBe("newer_message");
      await expect(saveDraft(w.work, { text: "x", model: "m", confidence: 1 })).rejects.toBeInstanceOf(StaleWorkError);
    });

    it("an older message that turns up changes what a draft was written on: it must be looked at again", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const [d] = await rows<DraftRow>("drafts"), [a] = await rows<ApprovalRow>("approval_requests"), c = await conv();
      const w = await captureWork(await live(), c, (await rows<MessageRow>("messages"))[0], { follow: true });
      if ("state" in w) throw new Error(w.state);
      await receive(event("OLD", 9, { text: "قبلها" }), "webhook");
      expect(await workState(w.work)).toBe("changed");
      expect(await reserveReply(w.work, { kind: "owner_reply", key: "k", text: "x", actor: ME.id, approvedBy: ME.id })).toBeNull();
      await expect(saveDraft(w.work, { text: "x", model: "m", confidence: 1 })).rejects.toMatchObject({ errorCode: "conversation_changed" });
      await expect(sendOwnerReply(ws, c.id, d.text, d.id, ME.id, "owner")).rejects.toMatchObject({ errorCode: "draft_already_handled" });
      expect(await conv()).toMatchObject({ status: "needs_owner", decision_reason: "an older message arrived; review conversation" });
      expect(await approve(ws, a.id, a.fingerprint, ME).catch((e) => e.errorCode ?? e.message)).not.toMatchObject({ status: "executed" });
      expect((await rows<ApprovalRow>("approval_requests"))[0]).toMatchObject({ status: "cancelled", note: "an older message arrived" });
      expect(world.sent).toHaveLength(0);
    });

    it.skipIf(!process.env.TEST_MESSAGE_ENFORCED)("the database refuses it too, whoever asks, and leaves comments alone", async () => {
      await start();
      await handleEvent(event("M", 2, { text: "سؤال" }));
      const c = await conv(), m = (await rows<MessageRow>("messages"))[0], [d] = await rows<DraftRow>("drafts"), [a] = await rows<ApprovalRow>("approval_requests");
      const action = { workspace_id: ws.id, channel_id: ch.id, conversation_id: c.id, message_id: m.id, kind: "auto_reply", idempotency_key: "raw", text: "x", target_id: "U9", status: "sending" };
      const code = async (q: PromiseLike<{ error: { code?: string } | null }>) => (await q).error?.code ?? "ok";
      expect(await code(db().from("outbound_actions").insert(action))).toBe("SK006");
      expect(await code(db().from("outbound_actions").insert({ ...action, context_rev: c.context_rev, connection_rev: 0, dispatch_started_at: new Date().toISOString() }))).toBe("SK006");
      expect(await code(db().from("drafts").insert({ conversation_id: c.id, message_id: m.id, text: "x", context_rev: c.context_rev }))).toBe("SK006");
      expect(await code(db().from("drafts").update({ text: "غيره" }).eq("id", d.id))).toBe("SK006");
      expect(await code(db().from("drafts").update({ status: "sent" }).eq("id", d.id))).toBe("SK006");
      expect(await code(db().from("approval_requests").update({ content: "غيره" }).eq("id", a.id))).toBe("SK006");
      expect(await code(db().from("drafts").update({ status: "rejected" }).eq("id", d.id))).toBe("ok");
      const comment = await world.conversation(ws, ch, { draft: "رد" });
      expect(await code(db().from("outbound_actions").insert({ ...action, conversation_id: comment.conv.id, message_id: comment.msg.id }))).toBe("ok");
    });
  });

  it("many at once: deletions, new messages, automatic replies and people, on separate connections", async () => {
    await start({ auto: true });
    const pause = () => new Promise((r) => setTimeout(r, Math.random() * 60));
    const people = Array.from({ length: 24 }, (_, i) => `P${i}`);
    world.sendDelay = 15;
    const failures: string[] = [];
    const quiet = (p: Promise<unknown>) => p.catch((e) => { if (!["StaleWorkError", "SendConflictError", "ConflictError", "AppError"].includes(e.constructor.name)) failures.push(`${e.constructor.name}: ${e.message}`); });
    await Promise.all(people.map(async (person, i) => {
      const words = `${SECRET} <${person}>`;
      await Promise.all([
        quiet(handleEvent(event(`${person}-1`, 1, { person, text: words }))),
        i % 2 ? quiet(pause().then(() => unsend(`${person}-1`, "in", person))) : null,
        i % 3 === 0 ? quiet(pause().then(() => handleEvent(event(`${person}-2`, 0, { person, text: "تاني" })))) : null,
        i % 4 === 0 ? quiet(pause().then(async () => { const c = await conv(person); if (c) await sendOwnerReply(ws, c.id, "رد شخص", undefined, ME.id, "owner"); })) : null,
      ]);
    }));
    await applyDeletions(Date.now() + 20_000);
    expect(failures).toEqual([]);
    const erased = people.filter((_, i) => i % 2);
    for (const p of erased) expect(await traces(`${SECRET} <${p}>`), p).toEqual([]);
    const sent = (await rows<ActionRow>("outbound_actions")).filter((a) => a.status === "sent");
    expect(sent.length).toBe(world.sent.length);
    const auto = sent.filter((a) => a.kind === "auto_reply").map((a) => a.message_id);
    expect(new Set(auto).size).toBe(auto.length);
    expect((await rows<ActionRow>("outbound_actions")).filter((a) => ["sending", "unknown"].includes(a.status))).toEqual([]);
  }, 60_000);
});

describe.skipIf(LIFECYCLE)("switched off, as it is until someone turns it on", () => {
  beforeEach(async () => {
    for (const h of ["error", "warn", "log", "info"] as const) vi.spyOn(console, h).mockImplementation(() => {});
    later.length = 0;
    await newWorld();
  });

  it("a deletion notice is answered and changes nothing; private messages work as before; none of the new functions is asked for", async () => {
    const asked: string[] = [];
    world.dbFault = (r) => (asked.push(r.path), false);
    await start();
    expect(await post([said("M", SECRET), deleted("M"), deleted("M", { timestamp: "junk" })])).toBe(200);
    await settle();
    await tick(Date.now() + 9_000);
    expect((await conv()).status).toBe("pending_approval");
    expect(await sendOwnerReply(ws, (await conv()).id, "رد", undefined, ME.id, "owner")).toMatchObject({ ok: true });
    expect(await rows("action_log")).not.toEqual(expect.arrayContaining([expect.objectContaining({ kind: "message_deletion_refused" })]));
    expect(asked.filter((p) => /message_|_message|deletion/.test(p) && p !== "rpc/record_inbound_message")).toEqual([]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIFECYCLE, getChannel, minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { recoverInterrupted } from "../src/lib/agent";
import { handleEvent } from "../src/modules/events/engine";
import { reopenConversation, sendOwnerReply, settleUnknownSend } from "../src/modules/approvals/owner-actions";
import { claimAction, moveAction } from "../src/lib/db";
import { findLinks, restrictedLink } from "../src/lib/links";
import { GraphError, GraphNetworkError } from "../src/lib/meta/graph";
import { certainlyNotSent } from "../src/shared/errors";
import type { IncomingComment, IncomingMessage } from "../src/shared/types";
import { recoverSends } from "../src/lib/outbound";
import { asksForBusinessFact, unverifiedFact } from "../src/lib/policy";
import { nextCursor, syncChannel } from "../src/lib/sync";

const ME = "00000000-0000-4000-8000-000000000001";
const soon = () => Date.now() + 20_000;
const comment = (id: string, text = "جامد"): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text, createdAt: new Date().toISOString(),
});
const dm = (id: string, o: Partial<IncomingMessage> = {}): IncomingMessage => ({
  type: "message", platform: "facebook", accountId: "ACC", contactId: "P1", messageId: id, text: "جامد", fromPage: false, createdAt: new Date().toISOString(), ...o,
});
const only = async (table: string) => (await world.rows(table))[0];
const logs = async () => (await world.rows("action_log")).map((l) => l.kind);

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

describe("what a failed send proves", () => {
  it("only a clear refusal, or never connecting, means nothing was posted", () => {
    expect(certainlyNotSent(new GraphError("bad", 400, 100))).toBe(true);
    expect(certainlyNotSent(new GraphNetworkError("dns", true))).toBe(true);
    expect(certainlyNotSent(new GraphError("oops", 500))).toBe(false);
    expect(certainlyNotSent(new GraphError("try later", 400, 2))).toBe(false);
    expect(certainlyNotSent(new GraphNetworkError("timeout"))).toBe(false);
  });
});

describe("a reply with an unknown outcome", () => {
  it("goes to the owner, blocks other replies, and is settled when found on the platform", async () => {
    const { ws, ch } = await world.setup();
    world.send = "accept_then_drop";
    world.readable = false;
    await handleEvent(comment("C1"));
    world.send = "ok";
    expect(await only("conversations")).toMatchObject({ status: "needs_owner", decision_reason: "send: outcome unknown" });
    const conv = String((await only("conversations")).id);
    await expect(sendOwnerReply(ws, conv, "رد تاني")).rejects.toThrow();
    await recoverSends(ws, ch);
    expect((await only("outbound_actions")).status).toBe("unknown"); // not visible: proves nothing
    world.readable = true;
    await recoverSends(ws, ch);
    expect(await only("outbound_actions")).toMatchObject({ status: "sent", external_id: "REPLY_1" });
    expect((await only("conversations")).status).toBe("auto_replied");
    expect((await only("drafts")).status).toBe("sent");
    expect((await world.rows("messages")).filter((m) => m.direction === "out")).toHaveLength(1);
    expect(world.sent).toHaveLength(1);
  });

  it("the owner can say it was not posted, and then send", async () => {
    const { ws } = await world.setup();
    world.send = "drop";
    await handleEvent(comment("C1"));
    world.send = "ok";
    const conv = String((await only("conversations")).id);
    const draft = String((await only("drafts")).id);
    expect(await settleUnknownSend(ws, conv, "check", ME)).toEqual({ settled: false });
    await settleUnknownSend(ws, conv, "not_sent", ME);
    await sendOwnerReply(ws, conv, "تسلم", draft, ME);
    expect(world.sent).toHaveLength(1);
    expect((await only("conversations")).status).toBe("replied");
    expect(await logs()).toEqual(expect.arrayContaining(["send_unknown", "send_not_posted", "owner_reply"]));
  });

  it("the owner can say it was posted", async () => {
    const { ws } = await world.setup();
    world.send = "drop";
    await handleEvent(comment("C1"));
    await settleUnknownSend(ws, String((await only("conversations")).id), "was_sent", ME);
    expect(await only("outbound_actions")).toMatchObject({ status: "sent", resolved_by: ME });
    expect((await only("conversations")).status).toBe("auto_replied");
  });

  it.skipIf(LIFECYCLE)("an echo of the private message settles it", async () => {
    await world.setup({ platform: "facebook" });
    world.send = "accept_then_drop";
    await handleEvent(dm("m1"));
    expect((await only("outbound_actions")).status).toBe("unknown");
    await handleEvent(dm("REPLY_1", { fromPage: true, text: world.sent[0].text }));
    expect(await only("outbound_actions")).toMatchObject({ status: "sent", external_id: "REPLY_1" });
    expect((await world.rows("messages")).filter((m) => m.direction === "out")).toHaveLength(1);
  });

  it.skipIf(LIFECYCLE)("a private message is found in Meta's conversation", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    world.send = "accept_then_500";
    await handleEvent(dm("m1"));
    await recoverSends(ws, ch);
    expect((await only("outbound_actions")).status).toBe("sent");
  });
});

describe("runs that were cut off", () => {
  const claim = async (over: Record<string, unknown>) => {
    const { ws, ch } = await world.setup();
    const { conv, msg } = await world.conversation(ws, ch, { at: minutesAgo(30) });
    const a = (await claimAction({
      workspace_id: ws.id, channel_id: ch.id, conversation_id: conv.id, message_id: msg.id, draft_id: null, kind: "auto_reply", idempotency_key: `auto:${msg.id}`, text: "تسلم", target_id: "C1", actor_user_id: null,
    }))!;
    await world.patch("outbound_actions", a.id, over);
    return { ws, ch, conv };
  };

  it("killed while sending: becomes unknown and is never sent again", async () => {
    const { ws, ch } = await claim({ started_at: minutesAgo(10) });
    for (let i = 0; i < 3; i++) await syncChannel(ws, await getChannel(ch.id), soon());
    expect(world.sent).toHaveLength(0);
    expect((await only("outbound_actions")).status).toBe("unknown");
    expect((await only("conversations")).status).toBe("needs_owner");
  });

  it("killed after sending: the inbox is completed without sending", async () => {
    const { ws, ch } = await claim({ status: "sent", external_id: "R9", started_at: minutesAgo(10), finished_at: minutesAgo(10) });
    await syncChannel(ws, ch, soon());
    await syncChannel(ws, ch, soon());
    expect(world.sent).toHaveLength(0);
    expect((await only("conversations")).status).toBe("auto_replied");
    expect(await logs()).toEqual(["auto_reply"]);
  });

  it("the daily job alone recovers a private message, as a draft", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    await world.conversation(ws, ch, { kind: "message", key: "P1", at: minutesAgo(20) });
    expect(await recoverInterrupted(ws, soon())).toMatchObject({ messages: 1 });
    expect((await only("conversations")).status).toBe("pending_approval");
    expect(world.sent).toHaveLength(0);
  });

  it("a message that keeps getting cut off goes to the owner", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    const { msg } = await world.conversation(ws, ch, { kind: "message", key: "P1", at: minutesAgo(20) });
    await world.patch("messages", msg.id, { processing_attempts: 3, processing_until: minutesAgo(5) });
    await syncChannel(ws, ch, soon());
    expect((await only("conversations")).status).toBe("needs_owner");
    expect(world.modelCalls).toBe(0);
  });
});

describe("claims and history", () => {
  it("one of many simultaneous claims wins, first time and after a failure", async () => {
    const { ws, ch } = await world.setup();
    const { conv, msg } = await world.conversation(ws, ch);
    const go = () => claimAction({ workspace_id: ws.id, channel_id: ch.id, conversation_id: conv.id, message_id: msg.id, draft_id: null, kind: "owner_reply", idempotency_key: "k", text: "x", target_id: "C1", actor_user_id: ME });
    const first = (await Promise.all(Array.from({ length: 20 }, go))).filter(Boolean);
    expect(first).toHaveLength(1);
    await moveAction(first[0]!.id, "sending", { status: "failed" });
    const second = (await Promise.all(Array.from({ length: 20 }, go))).filter(Boolean);
    expect(second).toHaveLength(1);
    expect(second[0]!.attempts).toBe(2);
  });

  it("records who approved what", async () => {
    const { ws, ch } = await world.setup();
    const { conv, draft } = await world.conversation(ws, ch, { draft: "تسلم" });
    await sendOwnerReply(ws, conv.id, "تسلم يا غالي", draft!.id, ME);
    expect(await only("outbound_actions")).toMatchObject({ kind: "owner_reply", actor_user_id: ME, draft_id: draft!.id, text: "تسلم يا غالي", status: "sent" });
    expect((await world.rows("action_log")).find((l) => l.kind === "owner_reply")!.detail).toMatchObject({ actor: ME, draft: draft!.id });
    expect(await only("drafts")).toMatchObject({ text: "تسلم", final_text: "تسلم يا غالي", status: "sent" });
  });

  it("the owner can still send a second, different reply", async () => {
    const { ws, ch } = await world.setup();
    const { conv } = await world.conversation(ws, ch);
    await sendOwnerReply(ws, conv.id, "الأول");
    await sendOwnerReply(ws, conv.id, "التاني");
    expect(world.sent).toHaveLength(2);
  });

  it("answers several people in one thread at the same time", async () => {
    await world.setup();
    await Promise.all(["C1", "C2", "C3"].map((id) => handleEvent({ ...comment(id), parentId: "TOP" })));
    expect(world.sent).toHaveLength(3);
  });

  it("reopening an answered comment never sends the quick reply again", async () => {
    const { ws, ch } = await world.setup({ brand: { quickReplies: [{ id: "q", enabled: true, triggers: ["لينك"], noWords: false, replies: ["اهو"] }] } });
    await handleEvent(comment("C1", "لينك"));
    await reopenConversation(ws, String((await only("conversations")).id));
    await syncChannel(ws, ch, soon());
    expect(world.sent).toHaveLength(1);
    expect(["replied", "pending_approval"]).toContain((await only("conversations")).status);
  });
});

describe("sync cursor", () => {
  it("never passes a comment that is not stored, and never moves back", () => {
    const t = (m: number) => new Date(Date.UTC(2026, 0, 1, 1, m)).toISOString();
    const now = Date.parse(t(59));
    expect(nextCursor(t(0), [t(5), t(9)], now, [t(7)])).toBe(new Date(Date.parse(t(7)) - 1000).toISOString());
    expect(nextCursor(t(6), [t(9)], now, [t(5)])).toBe(t(6));
  });

  it("one comment that can never be stored does not stop the ones after it", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    world.comments = Array.from({ length: 40 }, (_, i) => ({ id: `K${i}`, text: "🔥", at: new Date(Date.now() - 300_000 + i * 1000).toISOString() }));
    world.dbFault = (r) => JSON.stringify(r.body).includes('"K0"');
    let last;
    for (let i = 0; i < 4; i++) last = await syncChannel(ws, await getChannel(ch.id), soon());
    expect((await world.rows("messages")).length).toBe(39);
    expect(last).toMatchObject({ failed: 1 });
  });
});

describe("links and facts", () => {
  it("sorts links", () => {
    const kind = (t: string) => findLinks(t)[0]?.kind;
    expect(kind("https://idroid.run/x")).toBe("web");
    for (const t of ["https://wa.me/20", "chat.whatsapp.com/abc", "https://t.me/x", "wa[.]me/2", "wa dot me/2", "ｗａ.ｍｅ/2"]) expect(kind(t), t).toBe("contact");
    for (const t of ["http://x.com", "https://good.com@evil.com", "https://1.2.3.4/x", "javascript:alert(1)", "https://bit.ly/a", "https://xn--80ak6aa92e.com"]) expect(kind(t), t).toBe("unsafe");
  });
  it("lets through only what the owner allowed", () => {
    expect(restrictedLink("https://wa.me/2010", ["wa.me/2010"])).toBeNull();
    expect(restrictedLink("https://wa.me/2999", ["wa.me/2010"])).toBeTruthy();
    expect(restrictedLink("https://wa.me/20101", ["wa.me/2010"])).toBeTruthy();
    expect(restrictedLink("https://bit.ly/x?u=mysite.com", ["mysite.com"])).toBeTruthy();
  });
  it("never repeats a link hidden in a person's name", async () => {
    await world.setup({ brand: { quickReplies: [{ id: "q", enabled: true, triggers: ["1"], noWords: false, replies: ["اهلا {name}"] }] } });
    await handleEvent({ ...comment("C1", "1"), authorName: "wa.me/999" });
    expect(world.sent[0].text).toBe("اهلا");
  });
  it("checks numbers and business words against the approved answer", () => {
    expect(unverifiedFact("الكورس ٥٠٠ جنيه", "الكورس 500 جنيه")).toBeNull();
    expect(unverifiedFact("الكورس 450 جنيه", "الكورس 500 جنيه")).toBe("450");
    expect(unverifiedFact("متوفر دلوقتي", "")).toBe("متوفر");
    expect(unverifiedFact("ابدأ بـ HTML5", "")).toBeNull();
    expect(asksForBusinessFact("بِكام ده؟")).toBe(true);
    expect(asksForBusinessFact("جامد جدا")).toBe(false);
  });
});

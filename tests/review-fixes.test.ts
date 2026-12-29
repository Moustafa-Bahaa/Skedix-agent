import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { retryFailed } from "../src/lib/agent";
import { handleEvent } from "../src/modules/events/engine";
import { redraft, reopenConversation, sendOwnerReply, setConversationDone } from "../src/modules/approvals/owner-actions";
import { claimAction } from "../src/lib/db";
import { findLinks, restrictedLink } from "../src/lib/links";
import type { IncomingComment, IncomingMessage } from "../src/shared/types";
import { recoverSends } from "../src/lib/outbound";
import { syncChannel } from "../src/lib/sync";

const soon = () => Date.now() + 25_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const comment = (id: string, o: Partial<IncomingComment> = {}): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text: "جامد", createdAt: new Date().toISOString(), ...o,
});
const dm = (messageId: string, fromPage: boolean, text = "جامد"): IncomingMessage => ({
  type: "message", platform: "facebook", accountId: "ACC", contactId: "P1", messageId, text, fromPage, createdAt: new Date().toISOString(),
});
const conv = async () => (await world.rows("conversations"))[0];
/** Until the agent has read the message and waits for the model. A fixed pause is too short for a real database that has just been opened. */
const thinking = () => vi.waitFor(() => { if (!world.modelCalls) throw new Error("the model was not asked yet"); }, { timeout: 5000, interval: 10 });
/** Holds every model call until `go` is called. */
function hold() {
  let go = () => {};
  const gate = new Promise<void>((r) => (go = r));
  world.onModel = () => gate;
  return () => go();
}

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

describe("the owner acts while the agent is still working", () => {
  for (const auto of [true, false]) {
    it(`a reply from Skedix stops the agent (auto-reply ${auto ? "on" : "off"})`, async () => {
      const { ws } = await world.setup({ auto });
      const go = hold();
      const run = handleEvent(comment("C1"));
      await thinking();
      await sendOwnerReply(ws, String((await conv()).id), "ردي أنا");
      go();
      await run;
      expect(world.sent.map((s) => s.text)).toEqual(["ردي أنا"]);
      expect((await conv()).status).toBe("replied");
      expect((await world.rows("drafts")).filter((d) => d.status === "pending")).toHaveLength(0);
    });
  }

  it("a reply being sent at the very same moment stops it too", async () => {
    const { ws } = await world.setup();
    const go = hold();
    const run = handleEvent(comment("C1"));
    await thinking();
    world.sendDelay = 300;
    const mine = sendOwnerReply(ws, String((await conv()).id), "ردي أنا");
    await pause(60);
    go();
    await Promise.all([mine, run]);
    expect(world.sent.map((s) => s.text)).toEqual(["ردي أنا"]);
  });

  it("a reply from the Meta app stops it", async () => {
    await world.setup({ platform: "facebook" });
    const go = hold();
    const run = handleEvent(dm("m1", false));
    await pause(80);
    await handleEvent(dm("e1", true, "رد من التطبيق"));
    go();
    await run;
    expect(world.sent).toHaveLength(0);
    expect((await conv()).status).toBe("replied");
  });

  it("closing the conversation stops it", async () => {
    const { ws } = await world.setup();
    const go = hold();
    const run = handleEvent(comment("C1"));
    await pause(80);
    await setConversationDone(ws, String((await conv()).id));
    go();
    await run;
    expect(world.sent).toHaveLength(0);
    expect((await conv()).status).toBe("done");
  });

  it("a model failure after the owner answered does not lead to a second reply the next day", async () => {
    const { ws } = await world.setup();
    let fail = () => {};
    const gate = new Promise<void>((_, rej) => (fail = () => rej(new Error("model down"))));
    world.onModel = () => gate;
    const run = handleEvent(comment("C1")).catch(() => {});
    await pause(80);
    await sendOwnerReply(ws, String((await conv()).id), "ردي أنا");
    fail();
    await run;
    world.onModel = null;
    await retryFailed(ws);
    expect(world.sent).toHaveLength(1);
  });

  it("still writes a new draft when the owner asks for one after answering", async () => {
    const { ws } = await world.setup();
    await handleEvent(comment("C1"));
    const id = String((await conv()).id);
    await sendOwnerReply(ws, id, "ردي أنا");
    await redraft(ws, id);
    expect((await conv()).status).toBe("pending_approval");
    await setConversationDone(ws, id);
    await reopenConversation(ws, id);
    expect(world.sent).toHaveLength(2);
  });
});

describe("only words a person approved are posted automatically", () => {
  const faqs = [{ id: "ok", question: "الكورس متاح؟", answer: "الكورس مفتوح للكل" }];

  it("a faq is answered with the approved answer, word for word", async () => {
    await world.setup({ brand: { faqs } });
    world.cls = { ...world.cls, category: "faq", faqId: "ok" };
    world.reply = { reply: "الكورس مش مفتوح", confidence: 1 };
    await handleEvent(comment("C1", { text: "ينفع ادخل الكورس؟" }));
    expect(world.sent.map((s) => s.text)).toEqual(["الكورس مفتوح للكل"]);
  });

  it("praise is answered from the owner's list, never with the model's words", async () => {
    await world.setup({ brand: { praiseReplies: ["منور يا {name}"] } });
    for (const invented of ["عندنا فرع في المعادي", "الشهادة معتمدة دوليا", "هنرجعلك فلوسك لو معجبكش"]) {
      world.reply = { reply: invented, confidence: 1 };
      await handleEvent(comment(`C${invented.length}`));
    }
    expect(new Set(world.sent.map((s) => s.text))).toEqual(new Set(["منور يا ali"]));
  });

  it("praise waits for approval when the owner emptied the list", async () => {
    await world.setup({ brand: { praiseReplies: [] } });
    await handleEvent(comment("C1"));
    expect(world.sent).toHaveLength(0);
    expect((await conv()).status).toBe("pending_approval");
  });

  it("an approved answer with a link still waits", async () => {
    await world.setup({ brand: { faqs: [{ id: "ok", question: "q", answer: "كلمنا wa.me/2010" }] } });
    world.cls = { ...world.cls, category: "faq", faqId: "ok" };
    await handleEvent(comment("C1", { text: "ازاي اكلمكم؟" }));
    expect(world.sent).toHaveLength(0);
  });
});

describe("links with any ending", () => {
  it("finds them without https", () => {
    for (const t of ["youtu.be/abc", "shop.de/x", "example.eu", "site.africa/x", "bit.do/x", "example.solutions/pay", "discord.com/invite/x", "1.2.3.4/x", "wa。me/20", "موقع.مصر", "متجر.shop"])
      expect(findLinks(`شوف ${t} دلوقتي`).length, t).toBe(1);
    for (const t of ["Node.js", "app.tsx", "package.json", "styles.css", "نسخة 3.5", "تمام... شكرا", "تمام.شكرا", "e.g. كده", "v1.2.3"]) expect(findLinks(t), t).toEqual([]);
  });
  it("restricts the ones that hide or open a private chat", () => {
    for (const t of ["bit.do/x", "tiny.cc/x", "discord.com/invite/x", "1.2.3.4/x", "wa。me/20"]) expect(restrictedLink(t), t).toBeTruthy();
    for (const t of ["youtu.be/abc", "shop.de/x"]) expect(restrictedLink(t), t).toBeNull();
  });
});

describe("recovery", () => {
  it("runs even when Meta refuses to list comments", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    await world.conversation(ws, ch, { kind: "message", key: "P1", at: minutesAgo(20) });
    world.listFault = true;
    const r = await syncChannel(ws, ch, soon());
    expect(r.error).toBeTruthy();
    expect((await conv()).status).toBe("pending_approval");
  });

  it("one reply that can't be completed does not hold up the others", async () => {
    const { ws, ch } = await world.setup();
    for (const [key, over] of [
      ["K1", { status: "sent", external_id: "R1", started_at: minutesAgo(12), finished_at: minutesAgo(12) }],
      ["K2", { status: "sent", external_id: "R2", started_at: minutesAgo(11), finished_at: minutesAgo(11) }],
      ["K3", { status: "unknown", started_at: minutesAgo(1), finished_at: minutesAgo(1) }],
    ] as const) {
      const x = await world.conversation(ws, ch, { key, at: minutesAgo(30) });
      const a = await claimAction({ workspace_id: ws.id, channel_id: ch.id, conversation_id: x.conv.id, message_id: x.msg.id, draft_id: null, kind: "auto_reply", idempotency_key: key, text: "تسلم", target_id: key, actor_user_id: null });
      await world.patch("outbound_actions", a!.id, over);
    }
    world.sent.push({ id: "R3", target: "K3", text: "تسلم", at: new Date().toISOString() });
    world.dbFault = (r) => JSON.stringify(r.body).includes('"R1"');
    await recoverSends(ws, ch);
    const done = Object.fromEntries((await world.rows("outbound_actions")).map((r) => [r.idempotency_key, Boolean(r.finalized_at)]));
    expect(done).toEqual({ K1: false, K2: true, K3: true });
  });
});

describe("more comments than one sync can read", () => {
  const load = async (n: number) => {
    const { ws, ch } = await world.setup({ auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(60) });
    world.comments = Array.from({ length: n }, (_, i) => ({ id: `K${i}`, text: "🔥", at: new Date(Date.now() - 3000_000 + i * 1000).toISOString() }));
    return { ws, sync: async (d = soon()) => syncChannel(ws, await getChannel(ch.id), d), ch: () => getChannel(ch.id) };
  };
  const ids = async () => new Set(((await world.allRows("messages")) as { external_id: string }[]).map((m) => m.external_id));

  it("stores every one of 2,100 comments and moves on", async () => {
    const { sync, ch } = await load(2100);
    for (let i = 0; i < 6; i++) await sync();
    expect((await ids()).size).toBe(2100);
    expect((await ch()).sync_gaps).toEqual([]);
    expect(Date.parse((await ch()).synced_at!)).toBeGreaterThan(Date.now() - 1000_000);
  }, 120_000);

  it("keeps its place when an old page can't be stored, and finishes later", async () => {
    const { sync, ch } = await load(2100);
    world.dbFault = (r) => JSON.stringify(r.body).includes('"K60"');
    for (let i = 0; i < 4; i++) await sync();
    expect((await ids()).size).toBe(2099);
    expect((await ch()).sync_gaps).toHaveLength(1);
    world.dbFault = null;
    await sync();
    expect((await ids()).size).toBe(2100);
    expect((await ch()).sync_gaps).toEqual([]);
  }, 120_000);

  it("starts a gap over when Meta no longer accepts its page marker", async () => {
    const { ws, sync, ch } = await load(120);
    await world.patch("channels", (await ch()).id, { synced_at: new Date().toISOString(), sync_gaps: [{ post: "POST1", after: "EXPIRED", since: minutesAgo(60) }] });
    for (let i = 0; i < 3; i++) await sync();
    expect((await ids()).size).toBe(120);
    expect(ws).toBeTruthy();
  });

  it("reads long Facebook threads page by page too", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook", auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(60) });
    world.comments = Array.from({ length: 230 }, (_, i) => ({ id: `K${i}`, text: "🔥", at: new Date(Date.now() - 3000_000 + i * 1000).toISOString() }));
    for (let i = 0; i < 2; i++) await syncChannel(ws, await getChannel(ch.id), soon());
    expect((await ids()).size).toBe(230);
  });

  it("overlapping syncs lose nothing", async () => {
    const { sync, ch } = await load(2100);
    for (let i = 0; i < 4; i++) await Promise.all([sync(), sync()]);
    expect((await ids()).size).toBe(2100);
    expect((await ch()).sync_gaps).toEqual([]);
  }, 120_000);
});

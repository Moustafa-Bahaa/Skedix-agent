import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));

import { retryFailed } from "../src/lib/agent";
import { handleEvent } from "../src/modules/events/engine";
import { sendOwnerReply } from "../src/modules/approvals/owner-actions";
import { BrandProfileSchema } from "../src/lib/brand";
import { countBuckets, countWaiting, listConversations } from "../src/lib/db";
import type { IncomingComment } from "../src/shared/types";
import { decide, violatesBrand } from "../src/lib/policy";
import { syncChannel } from "../src/lib/sync";
import { NextRequest } from "next/server";
import { POST as metaWebhook } from "../src/app/api/webhooks/meta/route";

const soon = () => Date.now() + 20_000;
const comment = (id: string, text = "جامد", at = new Date().toISOString()): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text, createdAt: at,
});
const quick = { quickReplies: [{ id: "q1", enabled: true, triggers: ["لينك"], noWords: false, replies: ["اهو يا {name}"] }] };

beforeEach(async () => {
  pending.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
});

describe("1. duplicate external replies", () => {
  it("does not send again when saving failed after Meta accepted the reply", async () => {
    const { ws } = await world.setup();
    world.dbFault = (r) => world.sent.length > 0 && r.method !== "GET" && r.body.status !== "error" && r.path !== "action_log";
    await handleEvent(comment("C1")).catch(() => {});
    expect(world.sent).toHaveLength(1);
    world.dbFault = null;
    await retryFailed(ws);
    await retryFailed(ws);
    expect(world.sent).toHaveLength(1);
  });

  for (const mode of ["accept_then_drop", "accept_then_500"] as const) {
    it(`does not blindly retry an unknown outcome (${mode})`, async () => {
      const { ws } = await world.setup();
      world.send = mode;
      await handleEvent(comment("C1")).catch(() => {});
      world.send = "ok";
      await retryFailed(ws);
      expect(world.sent).toHaveLength(1);
    });
    it(`does not blindly retry a quick reply with an unknown outcome (${mode})`, async () => {
      const { ws } = await world.setup({ brand: quick });
      world.send = mode;
      await handleEvent(comment("C1", "لينك")).catch(() => {});
      world.send = "ok";
      await retryFailed(ws);
      expect(world.sent).toHaveLength(1);
    });
  }

  it("still retries a reply Meta clearly refused", async () => {
    const { ws } = await world.setup({ brand: quick });
    world.send = "reject";
    await handleEvent(comment("C1", "لينك"));
    expect(world.sent).toHaveLength(0);
    world.send = "ok";
    await retryFailed(ws);
    expect(world.sent).toHaveLength(1);
    expect((await world.rows("conversations"))[0].status).toBe("auto_replied");
  });
});

describe("2. concurrent approvals", () => {
  it("sends one reply for simultaneous approvals of the same draft", async () => {
    const { ws, ch } = await world.setup();
    const { conv, draft } = await world.conversation(ws, ch, { draft: "تسلم", conv: { status: "pending_approval" } });
    world.sendDelay = 40;
    const res = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => sendOwnerReply(ws, conv.id, `تسلم ${i % 2}`, draft!.id)));
    expect(world.sent).toHaveLength(1);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("sends one reply for a double click with no draft", async () => {
    const { ws, ch } = await world.setup();
    const { conv } = await world.conversation(ws, ch, { conv: { status: "needs_owner" } });
    world.sendDelay = 40;
    await Promise.allSettled([sendOwnerReply(ws, conv.id, "تمام"), sendOwnerReply(ws, conv.id, "تمام"), sendOwnerReply(ws, conv.id, "تمام")]);
    expect(world.sent).toHaveLength(1);
  });

  it("sends one reply when several workers retry the same conversation", async () => {
    const { ws, ch } = await world.setup();
    await world.conversation(ws, ch, { conv: { status: "error" } });
    world.sendDelay = 40;
    await Promise.all([retryFailed(ws), retryFailed(ws), retryFailed(ws)]);
    expect(world.sent).toHaveLength(1);
  });
});

describe("3. comments lost during sync", () => {
  const load = async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    return { ws, sync: async () => syncChannel(ws, await getChannel(ch.id), soon()) };
  };
  const saved = async () => (await world.rows("messages")).filter((m) => m.direction === "in").map((m) => m.external_id).sort();

  it("reads a comment again when it could not be stored", async () => {
    const { sync } = await load();
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(5) }, { id: "B", text: "سؤال", at: minutesAgo(4) }, { id: "C", text: "سؤال", at: minutesAgo(3) }];
    world.dbFault = (r) => JSON.stringify(r.body).includes('"A"');
    await sync();
    expect(await saved()).toEqual(["B", "C"]);
    world.dbFault = null;
    await sync();
    expect(await saved()).toEqual(["A", "B", "C"]);
  });

  it("does not lose a comment on the very first sync", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(5) }];
    world.dbFault = (r) => JSON.stringify(r.body).includes('"A"');
    await syncChannel(ws, await getChannel(ch.id), soon());
    expect((await getChannel(ch.id)).synced_at).toBeTruthy();
    expect(Date.parse((await getChannel(ch.id)).synced_at!)).toBeLessThan(Date.parse(world.comments[0].at));
  });

  it("does not skip comments beyond the page limit in a burst", async () => {
    const { sync } = await load();
    world.comments = Array.from({ length: 230 }, (_, i) => ({ id: `K${i}`, text: "🔥", at: new Date(Date.now() - 300_000 + i * 1000).toISOString() }));
    for (let i = 0; i < 20; i++) await sync();
    expect(await saved()).toHaveLength(230);
  });

  it("overlapping syncs store and process each comment once", async () => {
    const { sync } = await load();
    world.comments = Array.from({ length: 6 }, (_, i) => ({ id: `K${i}`, text: "سؤال", at: minutesAgo(5 - i / 2) }));
    await Promise.all([sync(), sync(), sync()]);
    expect(await saved()).toHaveLength(6);
    expect(world.modelCalls).toBe(12); // classify + draft, once each
  });
});

describe("4. stuck private messages", () => {
  const stuck = async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    const c = await world.conversation(ws, ch, { kind: "message", key: "P1", text: "ممكن اعرف اكتر؟", at: minutesAgo(20) });
    return { ws, ch, ...c };
  };

  it("recovers an interrupted message as a draft, without sending", async () => {
    const { ws, ch, conv } = await stuck();
    await syncChannel(ws, ch, soon());
    const row = (await world.rows("conversations")).find((r) => r.id === conv.id)!;
    expect(row.status).toBe("pending_approval");
    expect((await world.rows("drafts")).filter((d) => d.status === "pending")).toHaveLength(1);
    expect(world.sent).toHaveLength(0);
  });

  it("shows a stuck message in the waiting tab before it is recovered", async () => {
    const { ws, conv } = await stuck();
    expect((await listConversations(ws.id, { bucket: "wait" })).map((c) => c.id)).toEqual([conv.id]);
    expect(await listConversations(ws.id, { bucket: "auto" })).toHaveLength(0);
    expect(await countBuckets(ws.id)).toMatchObject({ wait: 1, auto: 0, all: 1 });
    expect((await countWaiting(ws.id)).all).toBe(1);
  });

  it("does not take over work that is still running", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    const { conv } = await world.conversation(ws, ch, { text: "سؤال قديم", at: minutesAgo(30), conv: { status: "error" } });
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    world.onModel = () => gate;
    const running = retryFailed(ws);
    await new Promise((r) => setTimeout(r, 60));
    await world.patch("conversations", conv.id, { status: "new" });
    world.onModel = null;
    await syncChannel(ws, ch, soon());
    release();
    await running;
    expect(world.modelCalls).toBe(2);
  });

  it("asks Meta to deliver again when an event could not be stored", async () => {
    await world.setup({ platform: "facebook" });
    const raw = JSON.stringify({ object: "page", entry: [{ id: "ACC", messaging: [{ sender: { id: "P9" }, recipient: { id: "ACC" }, timestamp: Date.now(), message: { mid: "m9", text: "السلام عليكم" } }] }] });
    const post = () =>
      metaWebhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
    world.dbFault = (r) => r.method === "POST";
    expect((await post()).status).toBe(500);
    await Promise.all(pending);
    world.dbFault = null;
    expect((await post()).status).toBe(200);
    await Promise.all(pending);
    expect(await world.rows("messages")).not.toHaveLength(0);
  });
});

describe("5. unsafe automatic replies", () => {
  const brand = BrandProfileSchema.parse({
    id: "t", name: "T",
    faqs: [{ id: "ok", question: "ابدأ منين", answer: "ابدأ بـ HTML وبعدها CSS" }, { id: "empty", question: "x", answer: " " }, { id: "todo", question: "x", answer: "PLACEHOLDER: write it" }],
  });
  const on = { autonomy: "semi_autonomous" as const, autoRepliesLastHour: 0, replyConfidence: 0.95 };
  const faq = (faqId: string) => decide({ category: "faq", faqId, mentionsMoneyOrPromise: false, isHostile: false, confidence: 0.99, reason: "" }, brand, on).action;

  it("answers a faq only from a real, filled-in answer", () => {
    expect(faq("ok")).toBe("auto_reply");
    for (const id of ["made-up", "empty", "todo"]) expect(faq(id), id).toBe("needs_approval");
  });

  it("catches every kind of link in a reply", () => {
    for (const t of ["wa.me/201000000000", "WA.ME/2010", "wa . me/2010", "api.whatsapp.com/send?phone=2", "t.me/abc", "bit.ly/x", "www.x.com", "x.com/a", "https://x.y", "m.me/page", "a@b.com", "tel:0100", "wa\u200b.me/20"])
      expect(violatesBrand(`كلمنا ${t}`, brand), t).toBeTruthy();
    for (const t of ["شكرا يا صاحبي", "جرب Node.js مع React", "افتح package.json", "تمام... شكرا"]) expect(violatesBrand(t, brand), t).toBeNull();
  });

  it("never posts a price the model invented, even when it is sure", async () => {
    await world.setup();
    world.reply = { reply: "تسلم! الكورس بـ 500 جنيه بس", confidence: 1 };
    await handleEvent(comment("C1"));
    for (const s of world.sent) expect(s.text).not.toMatch(/500|جنيه/);
  });

  it("holds a price question the model failed to flag", async () => {
    await world.setup({ brand: { faqs: [{ id: "ok", question: "q", answer: "ابدأ بـ HTML" }] } });
    world.cls = { ...world.cls, category: "faq", faqId: "ok" };
    await handleEvent(comment("C1", "بكام الكورس؟"));
    expect(world.sent).toHaveLength(0);
  });

  it("holds a quick reply with a contact link, and still sends one with a normal link", async () => {
    const rule = (id: string, t: string, reply: string) => ({ id, enabled: true, triggers: [t], noWords: false, replies: [reply] });
    await world.setup({ brand: { quickReplies: [rule("a", "واتس", "كلمنا wa.me/201000000000"), rule("b", "لينك", "اهو https://idroid.run/x")] } });
    await handleEvent(comment("C1", "واتس"));
    expect(world.sent).toHaveLength(0);
    expect((await world.rows("conversations"))[0].status).toBe("pending_approval");
    await handleEvent(comment("C2", "لينك"));
    expect(world.sent.map((s) => s.text)).toEqual(["اهو https://idroid.run/x"]);
  });

  it("still answers praise and a verified faq by itself", async () => {
    await world.setup({ brand: { faqs: [{ id: "ok", question: "ابدأ منين", answer: "ابدأ بـ HTML وبعدها CSS" }] } });
    await handleEvent(comment("C1"));
    world.cls = { ...world.cls, category: "faq", faqId: "ok" };
    world.reply = { reply: "ابدأ بـ HTML الأول وبعدها CSS", confidence: 0.95 };
    await handleEvent(comment("C2", "ابدأ منين؟"));
    expect(world.sent).toHaveLength(2);
  });
});

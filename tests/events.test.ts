import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, movePage, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));

import { NextRequest } from "next/server";
import { POST as metaWebhook } from "../src/app/api/webhooks/meta/route";
import { retryFailed } from "../src/lib/agent";
import { purgeOldEvents, retakeEvent } from "../src/lib/event-log";
import { fbToEvents } from "../src/lib/meta/adapters/facebook";
import { igToEvents } from "../src/lib/meta/adapters/instagram";
import { GraphError, GraphNetworkError } from "../src/lib/meta/graph";
import { readWebhook } from "../src/lib/meta/webhook";
import { syncChannel } from "../src/lib/sync";
import { enqueue, handleEvent, resumeEvents } from "../src/modules/events/engine";
import { invalidReason, normalize, type NormalizedEvent } from "../src/modules/events/event";
import { classifyFailure, MAX_ATTEMPTS, nextAttempt } from "../src/modules/events/failures";
import { AppError, DatabaseError } from "../src/shared/errors";
import type { ChannelRow, EventRow, IncomingComment, WorkspaceRow } from "../src/shared/types";

const soon = () => Date.now() + 25_000;
const AT = "2026-12-20T10:00:00.000Z";
const comment = (id: string, o: Partial<IncomingComment> = {}): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text: "سؤال", createdAt: new Date().toISOString(), ...o,
});
const post = async (body: unknown) => {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const res = await metaWebhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  await Promise.all(pending.splice(0));
  return res;
};
const igComment = (id: string, text = "سؤال") => ({ object: "instagram", entry: [{ id: "ACC", changes: [{ field: "comments", value: { id, text, from: { id: "U1", username: "ali" }, media: { id: "POST1" } } }] }] });
const dm = (mid: string, text = "السلام عليكم") => ({ object: "page", entry: [{ id: "ACC", messaging: [{ sender: { id: "P9" }, recipient: { id: "ACC" }, timestamp: Date.now(), message: { mid, text } }] }] });
const events = () => world.rows("inbound_events");
const event = async () => (await events())[0];
const inbound = async () => (await world.rows("messages")).filter((m) => m.direction === "in").map((m) => m.external_id);
const sync = async (ws: WorkspaceRow, ch: ChannelRow) => syncChannel(ws, await getChannel(ch.id), soon());

beforeEach(async () => {
  pending.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
});

describe("normalization", () => {
  const channel = (platform: "facebook" | "instagram") => ({ id: "CH", workspace_id: "WS", platform });
  const expected = (platform: string): NormalizedEvent => ({
    workspaceId: "WS", channelId: "CH", platform: platform as "facebook", type: "comment", direction: "in", externalId: "c1", threadKey: "top", postId: "p1", parentId: "top",
    sender: { id: "U1", name: "ali" }, contactId: "U1", content: "سؤال", occurredAt: AT,
  });

  it("a Facebook comment is the same event from the webhook and from the sync", () => {
    const [hook] = readWebhook({ object: "page", entry: [{ id: "ACC", changes: [{ field: "feed", value: { item: "comment", verb: "add", comment_id: "c1", post_id: "p1", parent_id: "top", message: "سؤال", from: { id: "U1", name: "ali" }, created_time: Date.parse(AT) / 1000 } }] }] }).events;
    const [api] = fbToEvents({ external_id: "ACC" }, "p1", [{ id: "c1", message: "سؤال", created_time: "2026-12-20T10:00:00+0000", from: { id: "U1", name: "ali" }, parent: { id: "top" } }], 0);
    expect(normalize(hook, channel("facebook"))).toEqual(expected("facebook"));
    expect(normalize(api, channel("facebook"))).toEqual(expected("facebook"));
  });

  it("an Instagram comment too (its webhook carries no time, so that is when it arrived)", () => {
    const [hook] = readWebhook({ object: "instagram", entry: [{ id: "ACC", changes: [{ field: "comments", value: { id: "c1", parent_id: "top", text: "سؤال", from: { id: "U1", username: "ali" }, media: { id: "p1" } } }] }] }).events;
    const api = igToEvents({ external_id: "ACC", username: "page" }, "p1", [{ id: "top", text: "x", timestamp: "2026-12-20T09:00:00+0000", username: "z", replies: { data: [{ id: "c1", text: "سؤال", timestamp: "2026-12-20T10:00:00+0000", username: "ali", from: { id: "U1" } }] } }], 0)[1];
    expect(normalize(api, channel("instagram"))).toEqual(expected("instagram"));
    expect({ ...normalize(hook, channel("instagram")), occurredAt: AT }).toEqual(expected("instagram"));
  });

  it("a private message and its echo share a thread, with the right sender", () => {
    const read = (m: object) => normalize(readWebhook({ object: "page", entry: [{ id: "ACC", messaging: [m] }] }).events[0], channel("facebook"));
    const t = Date.parse(AT);
    expect(read({ sender: { id: "P9" }, recipient: { id: "ACC" }, timestamp: t, message: { mid: "m1", text: "أهلا" } })).toEqual({
      workspaceId: "WS", channelId: "CH", platform: "facebook", type: "message", direction: "in", externalId: "m1", threadKey: "P9", postId: null, parentId: null,
      sender: { id: "P9", name: null }, contactId: "P9", content: "أهلا", occurredAt: AT,
    });
    expect(read({ sender: { id: "ACC" }, recipient: { id: "P9" }, timestamp: t, message: { mid: "m2", text: "أهلا بيك", is_echo: true } })).toMatchObject({
      direction: "out", threadKey: "P9", sender: { id: "ACC" }, contactId: "P9",
    });
  });
});

describe("validation", () => {
  const good = normalize(comment("c1"), { id: "CH", workspace_id: "WS", platform: "instagram" });
  it("accepts a normal event, emoji and all", () => {
    expect(invalidReason(good)).toBeNull();
    expect(invalidReason({ ...good, content: "🔥", sender: { id: null, name: null }, contactId: null })).toBeNull();
  });
  const bad: [string, Partial<NormalizedEvent>][] = [
    ["no id", { externalId: "" }], ["an id with a line break", { externalId: "a\nb" }], ["an endless id", { externalId: "x".repeat(1001) }],
    ["no text", { content: "" }], ["endless text", { content: "x".repeat(20_001) }],
    ["no real time", { occurredAt: "yesterday" }], ["a time in the future", { occurredAt: new Date(Date.now() + 3 * 86400_000).toISOString() }],
    ["an unknown platform", { platform: "tiktok" as never }],
  ];
  for (const [name, patch] of bad) it(`refuses ${name}`, () => expect(invalidReason({ ...good, ...patch })).toBeTruthy());
  it("never repeats what the person wrote", () => expect(invalidReason({ ...good, content: "سر".repeat(20_000) })).not.toContain("سر"));

  it("a payload that only looks like Meta's changes nothing", () => {
    for (const p of [null, 5, "x", [], { object: "page", entry: 5 }, { object: "page", entry: [null, { id: "A", changes: 5, messaging: [null, {}] }] }, { object: "constructor", entry: [] }, { object: "instagram", entry: [{ id: "A", changes: [null, { field: "comments" }] }] }])
      expect(readWebhook(p)).toEqual({ events: [], invalid: [], deletions: [] });
  });

  it("one unreadable item is logged with its reason, and the others go through", async () => {
    await world.setup({ platform: "facebook", auto: false });
    const good = dm("m1").entry[0].messaging[0];
    const res = await post({ object: "page", entry: [{ id: "ACC", messaging: [{ ...good, sender: {}, message: { mid: "m0", text: "سر" } }, { ...good, timestamp: "junk", message: { mid: "m2", text: "x" } }, good] }] });
    expect(res.status).toBe(200);
    expect(await inbound()).toEqual(["m1"]);
    const rejected = (await events()).filter((e) => e.status === "rejected");
    expect(rejected.map((e) => [e.external_id, e.error_kind, e.retryable]).sort()).toEqual([["m0", "invalid", false], ["m2", "invalid", false]]);
    expect(rejected.find((e) => e.external_id === "m0")!.error).toContain("sender");
  });

  it("a comment rejected from the webhook is still taken when the sync reads it properly", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    const broken = igComment("C1");
    delete (broken.entry[0].changes[0].value as { media?: object }).media;
    await post(broken);
    expect(await event()).toMatchObject({ status: "rejected", external_id: "C1" });
    world.comments = [{ id: "C1", text: "سؤال", at: minutesAgo(5) }];
    await sync(ws, ch);
    expect(await inbound()).toEqual(["C1"]);
    expect(await event()).toMatchObject({ status: "processed", source: "sync", error: null });
  });

  it("an invalid comment never holds up the sync", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    world.comments = [{ id: "BAD", text: "x".repeat(20_001), at: minutesAgo(5) }, { id: "OK", text: "سؤال", at: minutesAgo(4) }];
    await sync(ws, ch);
    await sync(ws, ch);
    expect(await inbound()).toEqual(["OK"]);
    expect((await events()).filter((e) => e.status === "rejected")).toHaveLength(1);
    expect(Date.parse((await getChannel(ch.id)).synced_at!)).toBeGreaterThan(Date.now() - 5 * 60_000);
  });
});

describe("idempotency", () => {
  it("the same event, many times and from every source at once, runs the agent once", async () => {
    const { ws, ch } = await world.setup();
    world.cls = { ...world.cls, category: "praise" };
    await world.patch("channels", ch.id, { synced_at: minutesAgo(10) });
    world.comments = [{ id: "C1", text: "جامد", at: minutesAgo(1) }];
    await Promise.all([
      ...Array.from({ length: 5 }, () => post(igComment("C1", "جامد"))),
      ...Array.from({ length: 3 }, () => sync(ws, ch)),
      enqueue(comment("C1", { text: "جامد" }), "import", { ws, channel: ch }),
    ]);
    await sync(ws, ch);
    expect(await events()).toHaveLength(1);
    expect(await inbound()).toEqual(["C1"]);
    expect(world.modelCalls).toBeLessThanOrEqual(2); // classify, and a draft if the queue won
    expect(world.sent.length).toBeLessThanOrEqual(1);
  });

  it("a comment stored before the event log existed is recognized", async () => {
    const { ws, ch } = await world.setup();
    await world.conversation(ws, ch, { key: "C1", conv: { status: "replied" } });
    expect(await handleEvent(comment("C1"))).toEqual({ skipped: "duplicate" });
    expect(world.modelCalls).toBe(0);
    expect(await event()).toMatchObject({ status: "processed", result: "already in the inbox" });
  });

  it("a comment and a private message may carry the same id", async () => {
    const { ch } = await world.setup({ platform: "facebook", auto: false });
    await handleEvent(comment("X1", { platform: "facebook" }));
    await post(dm("X1"));
    expect((await events()).map((e) => e.type).sort()).toEqual(["comment", "message"]);
    expect(ch.platform).toBe("facebook");
  });
});

describe("persistence", () => {
  it("keeps the event, where it went, how it ended, and what the platform sent", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await post(igComment("C1"));
    const [conv] = await world.rows("conversations");
    const [msg] = await world.rows("messages");
    expect(await event()).toMatchObject({
      workspace_id: ws.id, channel_id: ch.id, platform: "instagram", type: "comment", external_id: "C1", source: "webhook", status: "processed", result: "pending_approval",
      conversation_id: conv.id, message_id: msg.id, attempts: 1, claimed_until: null, error: null,
      event: { externalId: "C1", content: "سؤال", sender: { id: "U1", name: "ali" } }, raw: { id: "C1", media: { id: "POST1" } },
    });
  });

  it("a queued comment the account had answered is closed, not queued", async () => {
    const { ws, ch } = await world.setup();
    await enqueue(comment("C1", { createdAt: minutesAgo(5), pageReplies: [{ id: "R1", text: "تمام", createdAt: minutesAgo(4) }] }), "sync", { ws, channel: ch });
    expect(await event()).toMatchObject({ status: "processed", result: "answered_on_platform" });
    expect((await world.rows("conversations"))[0].status).toBe("replied");
  });

  it("is written before the conversation, the message or the model", async () => {
    await world.setup({ auto: false });
    const order: string[] = [];
    world.dbFault = (r) => (r.method === "POST" && order.push(r.path), false);
    world.onModel = async () => void order.push("model");
    await handleEvent(comment("C1"));
    expect(order.slice(0, 5)).toEqual(["inbound_events", "conversations", "rpc/record_inbound_message", "agent_executions", "tool_executions"]);
    expect(order.indexOf("model")).toBeGreaterThan(3);
  });

  it("text Postgres can't store doesn't lose the event", async () => {
    await world.setup({ auto: false });
    await post(igComment("C1", "جا\u0000مد \ud83d"));
    expect(await inbound()).toEqual(["C1"]);
  });

  it("nothing is kept about an account nobody here connected", async () => {
    await world.setup();
    const p = igComment("C1");
    p.entry[0].id = "SOMEONE";
    expect((await post(p)).status).toBe(200);
    expect((await post({ object: "instagram", entry: [{ id: "SOMEONE", changes: [{ field: "comments", value: { id: "C2", text: "x" } }] }] })).status).toBe(200);
    expect(await events()).toHaveLength(0);
  });

  it("drops rows after 30 days, and still recognizes the message", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await handleEvent(comment("OLD"));
    await handleEvent(comment("NEW"));
    const old = (await events()).find((e) => e.external_id === "OLD")!;
    await world.patch("inbound_events", old.id, { created_at: minutesAgo(31 * 1440) });
    await purgeOldEvents();
    expect((await events()).map((e) => e.external_id)).toEqual(["NEW"]);
    const calls = world.modelCalls;
    expect(await handleEvent(comment("OLD"))).toEqual({ skipped: "duplicate" });
    expect(world.modelCalls).toBe(calls);
    expect(ws.id).toBe(ch.workspace_id);
  });

  it("an event never joins a conversation of the workspace the channel was in before", async () => {
    const { ws, ch } = await world.setup();
    const { conv } = await world.conversation(ws, ch, { key: "C1", conv: { status: "replied" } });
    const next = await world.insert("workspaces", { slug: "next", name: "Next", brand: {}, auto_reply_enabled: true });
    await movePage(ch, next as unknown as WorkspaceRow);
    await handleEvent(comment("R1", { parentId: "C1" }));
    expect((await world.rows("messages")).filter((m) => m.conversation_id === conv.id)).toHaveLength(1);
    const joined = (await world.rows("messages")).find((m) => m.external_id === "R1");
    expect(joined).toMatchObject({ workspace_id: next.id });
    expect((await world.rows("conversations")).find((c) => c.id === joined!.conversation_id)).toMatchObject({ workspace_id: next.id });
  });
});

describe("failures", () => {
  it("are told apart: what may pass, and what never will", () => {
    const of = (e: unknown) => (({ kind, retryable }) => [kind, retryable])(classifyFailure(e));
    expect(of(new GraphError("expired", 401, 190))).toEqual(["permission", false]);
    expect(of(new GraphError("no permission", 403, 200))).toEqual(["permission", false]);
    expect(of(new GraphError("limit", 400, 4))).toEqual(["rate_limited", true]);
    expect(of(new GraphError("oops", 500, 2))).toEqual(["platform", true]);
    expect(of(new GraphError("bad id", 400, 100))).toEqual(["platform", false]);
    expect(of(new GraphNetworkError("dropped"))).toEqual(["platform", true]);
    expect(of(new DatabaseError("down", "08006"))).toEqual(["database", true]);
    expect(of(new DatabaseError("no such table", "42P01"))).toEqual(["database", true]);
    expect(of(new DatabaseError("bad value", "22P02"))).toEqual(["database", false]);
    expect(of(new AppError(502, "declined"))).toEqual(["refused", false]);
    expect(of(Object.assign(new Error("quota"), { status: 429 }))).toEqual(["service", true]);
    expect(of(Object.assign(new Error("key"), { status: 401 }))).toEqual(["permission", false]);
    expect(of("?")).toEqual(["internal", true]);
  });

  it("waits longer each time, then stops", () => {
    const waits = Array.from({ length: MAX_ATTEMPTS }, (_, i) => nextAttempt(i + 1, 0));
    expect(waits.map((w) => w && Date.parse(w) / 60_000)).toEqual([0, 1, 5, 30, 180, null]);
  });

  it("signed junk is refused", async () => expect((await post("{not json")).status).toBe(400));

  it("a model failure is on the event, and clears when the daily retry works", async () => {
    const { ws } = await world.setup({ auto: false });
    world.onModel = async () => { throw Object.assign(new Error("quota"), { status: 429 }); };
    expect((await post(igComment("C1"))).status).toBe(200);
    expect(await event()).toMatchObject({ status: "failed", error_kind: "service", error: "quota", retryable: true });
    world.onModel = null;
    await retryFailed(ws);
    expect(await event()).toMatchObject({ status: "processed", result: "pending_approval", error: null });
  });

  it("a lost permission shows on the channel, and clears once Meta answers again", async () => {
    const { ws, ch } = await world.setup();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (i: string | URL | Request, init?: RequestInit) =>
      String(i instanceof Request ? i.url : i).includes("graph.facebook.com") ? Promise.resolve(Response.json({ error: { message: "Session has expired", code: 190 } }, { status: 401 })) : real(i, init));
    expect((await sync(ws, ch)).error).toContain("expired");
    expect(await getChannel(ch.id)).toMatchObject({ status: "active", error: "Session has expired" });
    vi.stubGlobal("fetch", real);
    world.listFault = true; // another kind of error says nothing about the permission
    await sync(ws, ch);
    expect((await getChannel(ch.id)).error).toBe("Session has expired");
    world.listFault = false;
    await sync(ws, ch);
    expect((await getChannel(ch.id)).error).toBeNull();
  });

  it("an event cut off before the inbox joins the queue later, and gets a draft at most", async () => {
    const { ws, ch } = await world.setup({ platform: "facebook" });
    world.dbFault = (r) => r.path.startsWith("rpc/");
    expect((await post(dm("m1"))).status).toBe(500);
    world.dbFault = null;
    expect(await event()).toMatchObject({ status: "failed", error_kind: "database", retryable: true, claimed_until: null });
    await sync(ws, ch); // Meta never delivers it again
    expect(await inbound()).toEqual(["m1"]);
    expect(await event()).toMatchObject({ status: "processed", result: "pending_approval", attempts: 2, error: null });
    expect(world.sent).toHaveLength(0);
  });

  it("an event someone is working on is left alone; one whose run died is not", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    world.dbFault = (r) => r.path.startsWith("rpc/");
    await handleEvent(comment("C1")).catch(() => {});
    world.dbFault = null;
    const { id } = await event();
    await world.patch("inbound_events", id, { status: "received", claimed_until: new Date(Date.now() + 60_000).toISOString() });
    expect((await resumeEvents(ws, ch, soon())).resumed).toBe(0);
    expect(await handleEvent(comment("C1"))).toEqual({ skipped: "duplicate" });
    await world.patch("inbound_events", id, { claimed_until: minutesAgo(1) });
    const runs = await Promise.all([1, 2, 3].map(() => resumeEvents(ws, ch, soon())));
    expect(runs.reduce((n, r) => n + r.resumed, 0)).toBe(1);
    expect(await inbound()).toEqual(["C1"]);
  });

  it("of several runs taking the same unfinished event, one gets it", async () => {
    await world.setup();
    world.dbFault = (r) => r.path.startsWith("rpc/");
    await handleEvent(comment("C1")).catch(() => {});
    world.dbFault = null;
    const row = (await event()) as unknown as EventRow;
    const got = await Promise.all(Array.from({ length: 6 }, () => retakeEvent(row)));
    expect(got.filter(Boolean)).toHaveLength(1);
    expect(await event()).toMatchObject({ attempts: 2, status: "received" });
  });

  it("an unfinished event stays with the workspace it came to when the channel moves", async () => {
    const { ws, ch } = await world.setup();
    world.dbFault = (r) => r.path.startsWith("rpc/");
    await handleEvent(comment("C1")).catch(() => {});
    world.dbFault = null;
    const next = (await world.insert("workspaces", { slug: "next", name: "Next", brand: {}, auto_reply_enabled: true })) as unknown as WorkspaceRow;
    expect((await resumeEvents(next, await movePage(ch, next), soon())).resumed).toBe(0);
    expect(await inbound()).toEqual([]);
    expect(await event()).toMatchObject({ workspace_id: ws.id, retryable: false });
  });

  it("gives up after a limited number of tries, and says so", async () => {
    const { ws, ch } = await world.setup();
    world.dbFault = (r) => r.path.startsWith("rpc/");
    await handleEvent(comment("C1")).catch(() => {});
    for (let i = 0; i < 10; i++) {
      await world.patch("inbound_events", (await event()).id, { next_attempt_at: minutesAgo(1) });
      await resumeEvents(ws, ch, soon());
    }
    expect(await event()).toMatchObject({ status: "failed", retryable: false, attempts: MAX_ATTEMPTS });
  });

  it("a run that died while the agent was on it is marked, then finished by the queue", async () => {
    const { ws, ch } = await world.setup({ auto: false });
    await handleEvent(comment("C1", { createdAt: minutesAgo(20) }));
    const [conv] = await world.rows("conversations");
    await world.patch("conversations", conv.id, { status: "new", decision_reason: null });
    await world.patch("inbound_events", (await event()).id, { status: "processing", claimed_until: minutesAgo(5) });
    expect(await resumeEvents(ws, ch, soon())).toEqual({ resumed: 0, interrupted: 1 });
    expect(await event()).toMatchObject({ status: "failed", error_kind: "interrupted" });
    await sync(ws, ch);
    expect(await event()).toMatchObject({ status: "processed", error: null });
  });

  // Every database request of the whole path fails once, in turn. Meta delivers again after a 500.
  it("whichever database request fails, the event ends in the inbox once and is answered at most once", async () => {
    let broke = true;
    for (let n = 0; broke; n++) {
      await newWorld();
      const { ws, ch } = await world.setup();
      let i = 0;
      broke = false;
      world.dbFault = () => i++ === n && (broke = true);
      const res = await post(igComment("C1", "جامد"));
      world.dbFault = null;
      if (res.status === 500) expect((await post(igComment("C1", "جامد"))).status, `request ${n}`).toBe(200);
      await sync(ws, ch);
      expect(await inbound(), `request ${n}`).toEqual(["C1"]);
      expect(await events(), `request ${n}`).toHaveLength(1);
      expect(world.sent.length, `request ${n}`).toBeLessThanOrEqual(1);
      if (n > 80) throw new Error("the path never finished");
    }
  }, 120_000); // the database client waits and retries a failed read, once per round
});

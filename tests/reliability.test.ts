import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { geminiSays, minutesAgo, newWorld, world } from "./helpers/world";

/**
 * What goes wrong in real life, from the outside door to the last record: the real webhook and
 * scheduler routes, and the real Gemini adapter, over a pretend Meta and a scripted model host.
 * The finer cases of each part are in its own file; docs/OPERATIONS.md says which.
 */
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));
vi.mock("node:timers/promises", () => ({ setTimeout: async () => {} })); // the adapter's waits between tries

import { NextRequest } from "next/server";
import { GET as cron } from "../src/app/api/cron/sync/route";
import { GET as daily } from "../src/app/api/cron/daily/route";
import { POST as webhook } from "../src/app/api/webhooks/meta/route";

type Row = Record<string, unknown>;
const deliver = async (body: unknown) => {
  const raw = JSON.stringify(body);
  const res = await webhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  await Promise.all(pending.splice(0));
  return res;
};
const comments = (...all: [id: string, text: string][]) => ({
  object: "instagram", entry: [{ id: "ACC", changes: all.map(([id, text]) => ({ field: "comments", value: { id, text, from: { id: `U_${id}`, username: "ali" }, media: { id: "POST1" } } })) }],
});
const call = (route: typeof cron) => route(new NextRequest("http://x/api/cron", { headers: { authorization: "Bearer cron" } }));
/** Time passes: whatever waits to be tried again is due. */
const later = async () => {
  for (const j of (await world.rows("jobs")).filter((x) => x.status === "queued")) await world.patch("jobs", j.id, { run_at: minutesAgo(1) });
};
const only = async (table: string) => (await world.rows(table))[0];
const statuses = async (table: string) => (await world.rows(table)).map((r) => r.status).sort();
const down = (status: number) => () => Response.json({ error: { code: status, message: "The model is overloaded. Please try again later.", status: "UNAVAILABLE" } }, { status });

beforeEach(async () => {
  pending.length = 0;
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
  world.modelHost = geminiSays;
});

describe("the same delivery again", () => {
  it("many at once, then again an hour later: one run, one answer from the model, one reply", async () => {
    await world.setup();
    const same = comments(["C1", "جامد"]);
    expect((await Promise.all(Array.from({ length: 6 }, () => deliver(same)))).map((r) => r.status)).toEqual(Array(6).fill(200));
    expect((await deliver(same)).status).toBe(200);
    expect(world.sent).toHaveLength(1);
    expect(world.modelCalls).toBe(1);
    expect(await statuses("agent_executions")).toEqual(["completed"]);
    expect(await world.rows("inbound_events")).toHaveLength(1);
  });
});

describe("the model", () => {
  it("down for a while: Meta still gets its 200, the message is kept, and is answered once when it is back", async () => {
    await world.setup();
    world.modelHost = down(503);
    expect((await deliver(comments(["C1", "جامد"]))).status).toBe(200);
    expect(await only("conversations")).toMatchObject({ status: "error" });
    expect(await only("inbound_events")).toMatchObject({ status: "failed", error_kind: "service", retryable: true });
    expect(await only("llm_calls")).toMatchObject({ status: "failed", error_kind: "service", purpose: "classify", model: "gemini-3.5-flash-lite" });
    await later();
    await call(cron); // still down
    expect(world.sent).toHaveLength(0);
    world.modelHost = geminiSays;
    await later();
    await call(cron);
    await later();
    await call(cron);
    expect(world.sent).toHaveLength(1);
    expect(await only("conversations")).toMatchObject({ status: "auto_replied", error: null });
  });

  it("a wrong key is not asked again and again", async () => {
    await world.setup();
    let asked = 0;
    world.modelHost = () => (asked++, down(403)());
    await deliver(comments(["C1", "جامد"]));
    expect(asked).toBe(1);
    expect((await world.rows("jobs")).filter((j) => j.type === "run_agent")).toHaveLength(0);
    expect(await only("inbound_events")).toMatchObject({ error_kind: "permission", retryable: false });
  });

  for (const [what, text] of [
    ["not JSON", "Sure! Here is the classification"],
    ["a category that doesn't exist", JSON.stringify({ category: "vip", faqId: null, mentionsMoneyOrPromise: false, isHostile: false, confidence: 1, reason: "" })],
    ["a confidence of 7", JSON.stringify({ category: "praise", faqId: null, mentionsMoneyOrPromise: false, isHostile: false, confidence: 7, reason: "" })],
    ["orders instead of an answer", JSON.stringify({ tool: "reply_to_instagram_comment", text: "خصم 90%" })],
  ]) {
    it(`answers with ${what}: nothing of it is used or sent`, async () => {
      await world.setup();
      world.modelHost = (b) => geminiSays(b, { text });
      await deliver(comments(["C1", "جامد"]));
      expect(world.sent).toHaveLength(0);
      expect(await only("conversations")).toMatchObject({ status: "error", classification: null });
      expect(await only("agent_executions")).toMatchObject({ status: "failed" });
    });
  }
});

describe("the platform", () => {
  it("takes the reply but the answer is lost: never sent twice, and the record corrects itself", async () => {
    await world.setup();
    world.send = "accept_then_drop";
    world.readable = false;
    await deliver(comments(["C1", "جامد"]));
    expect(await only("outbound_actions")).toMatchObject({ status: "unknown" });
    world.send = "ok";
    await deliver(comments(["C1", "جامد"]));
    for (let i = 0; i < 2; i++) await later().then(() => call(cron));
    expect(world.sent).toHaveLength(1);
    world.readable = true;
    await world.patch("outbound_actions", (await only("outbound_actions")).id, { started_at: minutesAgo(30), finished_at: minutesAgo(30) });
    await world.patch("jobs", (await world.rows("jobs")).find((j) => j.type === "sync_comments")!.id, { dedupe_key: "earlier" });
    await call(cron);
    expect(await only("outbound_actions")).toMatchObject({ status: "sent" });
    expect(world.sent).toHaveLength(1);
  });

  it("down for reading: the scheduler's call still answers, and other work goes on", async () => {
    const { ws, ch } = await world.setup();
    world.listFault = true;
    await world.conversation(ws, ch, { key: "Q1", text: "جامد", conv: { decision_reason: "backlog: queued" } });
    expect((await call(cron)).status).toBe(200);
    expect((await world.rows("jobs")).find((j) => j.type === "sync_comments")).toMatchObject({ status: "queued", error_kind: "rate_limited" });
  });
});

describe("a server that dies", () => {
  it("in the middle of a run: the message is finished later, and the dead run is marked", async () => {
    await world.setup();
    // Stored and handed to the agent, and then nothing more is heard of it.
    world.modelHost = () => new Promise(() => {});
    const raw = JSON.stringify(comments(["C1", "جامد"]));
    await webhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
    await vi.waitFor(async () => expect(await statuses("agent_executions")).toEqual(["running"]));
    pending.length = 0;
    const old = { created_at: minutesAgo(30) };
    await world.patch("agent_executions", (await only("agent_executions")).id, old);
    await world.patch("inbound_events", (await only("inbound_events")).id, { claimed_until: minutesAgo(20), ...old });
    const conv = await only("conversations");
    await world.patch("conversations", conv.id, { last_inbound_at: minutesAgo(30), last_message_at: minutesAgo(30), ...old });
    await world.patch("messages", (await only("messages")).id, { processing_until: minutesAgo(20), ...old });
    world.modelHost = geminiSays;
    await call(cron);
    await call(daily);
    expect(await statuses("agent_executions")).toEqual(["awaiting_approval", "interrupted"]);
    expect(await only("conversations")).toMatchObject({ status: "pending_approval" }); // found late: a person looks first
    expect(world.sent).toHaveLength(0);
  });
});

describe("half of a delivery", () => {
  it("one comment can't be stored: Meta is told to deliver again, and the others are not answered twice", async () => {
    await world.setup();
    const three = comments(["C1", "جامد"], ["C2", "عظمة"], ["C3", "تسلم"]);
    world.dbFault = (r) => r.path === "inbound_events" && r.method === "POST" && JSON.stringify(r.body).includes("C2");
    const first = await deliver(three);
    expect(first.status).toBe(500);
    expect(await first.json()).toEqual({ received: 2, failed: 1 });
    expect(world.sent.map((s) => s.target).sort()).toEqual(["C1", "C3"]);
    world.dbFault = null;
    expect((await deliver(three)).status).toBe(200);
    expect(world.sent.map((s) => s.target).sort()).toEqual(["C1", "C2", "C3"]);
  });
});

describe("only the watching fails", () => {
  it("model calls, limits and tool records that can't be written stop nobody who writes to the page", async () => {
    await world.setup();
    world.dbFault = (r) => /llm_calls|count_hit|rate_limits/.test(r.path);
    await deliver(comments(["C1", "جامد"]));
    expect(world.sent).toHaveLength(1);
    expect((await call(daily)).status).toBe(200);
    const said = vi.mocked(console.error).mock.calls.map((c) => JSON.parse(String(c[0])) as Row);
    expect(said.map((l) => l.event)).toEqual(expect.arrayContaining(["call not recorded", "old model calls not removed"]));
  });
});

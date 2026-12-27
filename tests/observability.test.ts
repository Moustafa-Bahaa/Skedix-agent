import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { geminiSays, minutesAgo, newWorld, world } from "./helpers/world";

const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));
let me: { user: { id: string; email: null }; ws: WorkspaceRow; role: "owner"; workspaces: [] };
vi.mock("../src/lib/auth", async (orig) => ({ ...(await orig<object>()), requireApi: async () => me }));

import { NextRequest } from "next/server";
import { POST as conversationRoute } from "../src/app/api/conversations/[id]/route";
import { GET as cron } from "../src/app/api/cron/sync/route";
import { POST as waitlist } from "../src/app/api/waitlist/route";
import { POST as webhook } from "../src/app/api/webhooks/meta/route";
import { purgeLlmCalls } from "../src/lib/llm-log";
import { sendTelegram } from "../src/lib/telegram";
import { costOf } from "../src/modules/analytics/cost";
import { llmHealth, queueHealth, readHealth } from "../src/modules/analytics/health";
import { inTrace, log, redact } from "../src/shared/log";
import type { WorkspaceRow } from "../src/shared/types";

type Row = Record<string, unknown>;
let lines: Row[] = [];
const ME = "00000000-0000-4000-8000-000000000001";
const SECRET_WORDS = "كلام الزبون السري";

const deliver = async (id: string, text: string) => {
  const raw = JSON.stringify({ object: "instagram", entry: [{ id: "ACC", changes: [{ field: "comments", value: { id, text, from: { id: "U1", username: "ali_private" }, media: { id: "POST1" } } }] }] });
  const res = await webhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  await Promise.all(pending.splice(0));
  return res;
};

beforeEach(async () => {
  lines = [];
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation((s) => void lines.push(JSON.parse(String(s))));
  await newWorld();
  world.modelHost = geminiSays;
});

describe("a trace", () => {
  it("follows one comment from the webhook to the reply, in the log and in the records", async () => {
    const { ws } = await world.setup();
    const res = await deliver("C1", "جامد");
    const trace = res.headers.get("x-trace-id")!;
    expect(trace).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(lines.map((l) => l.trace))).toEqual(new Set([trace]));
    const said = lines.map((l) => `${l.area} ${l.event}`);
    expect(said).toEqual(expect.arrayContaining(["events received", "agent started", "llm call", "tool finished", "external call", "agent finished", "events finished", "request answered"]));

    const run = (await world.rows("agent_executions"))[0];
    const during = lines.filter((l) => ["llm", "tool"].includes(l.area as string) || l.event === "finished" && l.area === "agent");
    expect(during.length).toBeGreaterThan(2);
    for (const l of during) expect(l).toMatchObject({ execution: run.id, workspace: ws.id, source: "webhook" });
    expect((await world.rows("llm_calls"))[0]).toMatchObject({ workspace_id: ws.id, agent_execution_id: run.id, trace_id: trace, purpose: "classify", provider: "gemini", model: "gemini-3.5-flash-lite", status: "ok", input_tokens: 1000, output_tokens: 50 });
    expect(lines.find((l) => l.area === "tool" && l.tool === "reply_to_instagram_comment")).toMatchObject({ ok: true, policy: "allow", risk: "high" });
    expect(lines.find((l) => l.area === "external" && String(l.call).startsWith("POST"))).toMatchObject({ service: "meta", call: "POST :id/replies", status: 200 });
  });

  it("says who decided and why when something was held", async () => {
    await world.setup();
    world.cls = { ...world.cls, category: "question" };
    await deliver("C1", "ازاي ابدأ");
    expect(lines.find((l) => l.area === "approval")).toMatchObject({ event: "approval_requested", tool: "reply_to_instagram_comment" });
    expect(lines.find((l) => l.area === "agent" && l.event === "finished")).toMatchObject({ ending: "awaiting_approval" });
  });

  it("covers the scheduler's jobs, each by its id", async () => {
    await world.setup();
    const res = await cron(new NextRequest("http://x/api/cron/sync", { headers: { authorization: "Bearer cron" } }));
    const job = (await world.rows("jobs")).find((j) => j.type === "sync_comments")!;
    expect(lines.find((l) => l.area === "jobs" && l.job === job.id)).toMatchObject({ event: "finished", type: "sync_comments", how: "succeeded", trace: res.headers.get("x-trace-id"), source: "cron:sync" });
  });

  it("a person's request too, and two at once keep theirs apart", async () => {
    const { ws, ch } = await world.setup();
    me = { user: { id: ME, email: null }, ws, role: "owner", workspaces: [] };
    const { conv } = await world.conversation(ws, ch, { text: "ازاي" });
    const ask = () => conversationRoute(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ action: "assist" }) }), { params: Promise.resolve({ id: conv.id }) });
    const ids = (await Promise.all([ask(), ask()])).map((r) => r.headers.get("x-trace-id"));
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(lines.filter((l) => l.trace === id && l.area === "llm")).toHaveLength(1);
    inTrace({ source: "outer" }, () => inTrace({ workspace: "w" }, () => log.info("[x] inside")));
    expect(lines.at(-1)).toMatchObject({ source: "outer", workspace: "w" });
  });
});

describe("the log never holds", () => {
  it("what people wrote, who they are, or what was answered", async () => {
    await world.setup();
    world.cls = { ...world.cls, category: "question", reason: SECRET_WORDS };
    world.reply = { reply: `رد على ${SECRET_WORDS}`, confidence: 0.9 };
    await deliver("C1", SECRET_WORDS);
    world.modelHost = () => Response.json({ error: { code: 500, message: "boom" } }, { status: 400 });
    await deliver("C2", SECRET_WORDS);
    const all = JSON.stringify(lines);
    expect(lines.length).toBeGreaterThan(10);
    for (const never of [SECRET_WORDS, "ali_private", "رد على", "tok", "service_role"]) expect(all, never).not.toContain(never);
  });

  it("a secret, wherever it turns up", () => {
    const meta = `EAA${"Bz9".repeat(20)}`;
    for (const [text, secret] of [
      [`GET https://graph.facebook.com/me?access_token=${meta}&x=1`, meta],
      [`bad token ${meta}`, meta],
      ["https://api.telegram.org/bot123456789:AAE-abc_def/sendMessage failed", "AAE-abc_def"],
      ["Authorization: Bearer abc.def-123", "abc.def-123"],
      [`{"api_key":"hunter2hunter2"}`, "hunter2"],
      [`key AIza${"x".repeat(35)}`, "xxxx"],
      ["jwt eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl", "eyJzdWIi"],
      ["Key (email)=(sara@example.com) already exists", "sara@"],
      ["call me on +20 101 234 5678 please", "234"],
      ["01012345678", "0101"],
    ]) expect(redact(text), text).not.toContain(secret);
  });

  it("but still says what is needed to find the fault", () => {
    const id = "0b7c1c2e-6f0e-4b61-9a3c-1f2e3d4c5b6a";
    for (const t of [`run ${id} failed`, "comment 17912345678901234 failed", "2026-12-27T10:00:00.000Z", "(#190) Error validating access token: Session has expired", "status code: 503"]) expect(redact(t)).toBe(t);
    log.error("[api]", Object.assign(new Error("no such column"), { code: "42703" }));
    expect(lines.at(-1)).toMatchObject({ level: "error", area: "api", event: "failed", error: { message: "no such column", code: "42703" } });
    expect(JSON.stringify(lines.at(-1))).toContain("observability.test.ts");
  });

  it("the address of an outside call, only its shape", async () => {
    world.telegramFault = { status: 403, description: "blocked" };
    await sendTelegram("5551234", SECRET_WORDS).catch(() => {});
    expect(lines.at(-1)).toMatchObject({ service: "telegram", call: "POST sendMessage", status: 403 });
  });
});

describe("the numbers", () => {
  const call = (o: Row = {}) => ({ purpose: "classify", model: "gemini-3.5-flash-lite", status: "ok", ms: 1000, input_tokens: 1000, output_tokens: 100, ...o }) as Parameters<typeof llmHealth>[0][number];

  it("latency, tokens and cost, with nothing counted that isn't known", () => {
    const h = llmHealth([
      ...Array.from({ length: 19 }, (_, i) => call({ ms: (i + 1) * 100 })), call({ ms: 60_000, purpose: "draft", model: "gemini-3.8-flash" }),
      call({ status: "failed", ms: 90_000, input_tokens: 0, output_tokens: 0 }), call({ status: "cancelled", ms: 5 }), call({ model: "something-new" }),
    ]);
    expect(h).toMatchObject({ calls: 22, failed: 1, refused: 0, median: 1, p95: 1.9, unpriced: 1, input: 21_000 });
    expect(h.cost).toBeCloseTo(19 * (0.0003 + 0.00025) + 0.0015 + 0.00075, 6);
    expect(h.byPurpose.map((p) => p.purpose)).toEqual(["classify", "draft"]);
    expect(llmHealth([])).toMatchObject({ calls: 0, median: null, p95: null, cost: null });
  });

  it("a model is priced by its name, not by one that only starts the same", () => {
    expect(costOf("claude-haiku-5-5-20261001", 1e6, 1e6)).toBeCloseTo(0.6);
    expect(costOf("gemini-3.8-flash-cyber", 1e6, 1e6)).toBeNull();
    expect(costOf("gemini-3.5-flash-lite", 1e6, 0)).toBeCloseTo(0.3);
  });

  it("a queue that nobody comes for", () => {
    const now = Date.now();
    const job = (status: string, minutes: number, lease: number | null = null) => ({ type: "t", status, run_at: new Date(now - minutes * 60_000).toISOString(), attempts: 1, lease_until: lease === null ? null : new Date(now + lease).toISOString() }) as Parameters<typeof queueHealth>[0][number];
    expect(queueHealth([job("queued", -30), job("queued", 6)], now)).toMatchObject({ waiting: 2, lateMinutes: 6, state: "ok" }); // the scheduler comes every 5 minutes
    expect(queueHealth([job("queued", 25)], now).state).toBe("late");
    expect(queueHealth([job("queued", 61), job("running", 9, -1), job("running", 1, 1000), job("failed", 1)], now)).toMatchObject({ state: "stopped", running: 2, stuck: 1, failed: 1 });
    expect(queueHealth([], now)).toMatchObject({ lateMinutes: 0, state: "ok" });
  });

  it("come from the workspace's own records, and one part missing leaves the rest", async () => {
    const { ws } = await world.setup();
    const other = await world.insert("workspaces", { slug: "other", name: "O", brand: {}, auto_reply_enabled: true });
    await deliver("C1", "جامد");
    world.telegramFault = null;
    await world.insert("tool_executions", { workspace_id: ws.id, tool: "read_post", risk: "low", status: "failed", stage: "execution", error_code: "execution_failed" });
    const h = await readHealth(ws.id);
    expect(h).toMatchObject({ llm: { calls: 1, unpriced: 0 }, tools: { failed: 1, byTool: [{ tool: "read_post", failed: 1 }] }, queue: { state: "ok" }, events: { failed: 0, rejected: 0 } });
    expect(await readHealth(other.id as string)).toMatchObject({ llm: { calls: 0 }, tools: { total: 0 } });
    world.dbFault = (r) => r.path === "llm_calls"; // migration 0013 not run
    expect(await readHealth(ws.id)).toMatchObject({ llm: null, tools: { failed: 1 } });
  });

  it("model calls are dropped after 30 days", async () => {
    await world.setup();
    await deliver("C1", "جامد");
    await deliver("C2", "جامد");
    await world.patch("llm_calls", (await world.rows("llm_calls"))[0].id, { created_at: minutesAgo(31 * 1440) });
    await purgeLlmCalls();
    expect(await world.rows("llm_calls")).toHaveLength(1);
  });
});

describe("limits", () => {
  const join = (n: number, ip = "1.2.3.4") => waitlist(new NextRequest("http://x/api/waitlist", { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify({ email: `p${n}@example.com` }) }));

  it("the open form stops one address, even all at once, and keeps no address", async () => {
    const got = await Promise.all(Array.from({ length: 9 }, (_, i) => join(i)));
    expect(got.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 429, 429, 429, 429]);
    expect((await join(20, "5.6.7.8")).status).toBe(200);
    expect(JSON.stringify(await world.rows("rate_limits").catch(() => []))).not.toContain("1.2.3.4");
  });

  it("asking the model has a limit for each workspace, and it passes", async () => {
    const { ws, ch } = await world.setup();
    const { conv } = await world.conversation(ws, ch, { text: "ازاي" });
    me = { user: { id: ME, email: null }, ws, role: "owner", workspaces: [] };
    const ask = () => conversationRoute(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ action: "assist" }) }), { params: Promise.resolve({ id: conv.id }) });
    expect((await ask()).status).toBe(200);
    await world.setCount(`assist:${ws.id}`, { hits: 40 });
    const calls = world.modelCalls;
    const no = await ask();
    expect(no.status).toBe(429);
    expect((await no.json()).error).toContain("استنى");
    expect(world.modelCalls).toBe(calls);
    await world.setCount(`assist:${ws.id}`, { window_start: minutesAgo(11) });
    expect((await ask()).status).toBe(200);
  });
});

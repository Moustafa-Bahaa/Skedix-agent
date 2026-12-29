import { beforeEach, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { NextRequest } from "next/server";
import { GET as daily } from "../src/app/api/cron/daily/route";
import { processBacklog } from "../src/lib/agent";
import { REASON } from "../src/modules/conversations/rules";
import { enqueueJobs } from "../src/modules/jobs/queue";
import { runJobs } from "../src/modules/jobs/worker";

const PRIVATE = "synthetic private retry customer sentence fixture";
let lines: Record<string, unknown>[];

beforeEach(async () => {
  lines = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line) => {
    if (typeof line !== "string") return;
    try { lines.push(JSON.parse(line)); } catch { /* non-structured test output */ }
  });
  await newWorld();
  world.onModel = async () => { throw Object.assign(new Error(PRIVATE), { status: 503 }); };
});

function expectSafe(area: string, event: string, fields: Record<string, unknown>) {
  expect(lines.find((l) => l.area === area && l.event === event)).toMatchObject(fields);
  expect(JSON.stringify(lines)).not.toContain(PRIVATE);
  expect(world.sent).toHaveLength(0);
}

it("a failed agent job retries with structured telemetry, not provider text", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook", auto: false });
  const c = await world.conversation(ws, ch, { kind: "message", conv: { status: "error" } });
  await enqueueJobs([{ workspaceId: ws.id, type: "run_agent", payload: { conversationId: String(c.conv.id), messageId: String(c.msg.id) } }]);
  expect(await runJobs(Date.now() + 30_000)).toMatchObject({ ran: 1, retried: 1 });
  expect((await world.rows("jobs"))[0]).toMatchObject({ status: "queued", error_kind: "service", error: PRIVATE });
  expectSafe("jobs", "attempt failed", { type: "run_agent", error_kind: "service", retryable: true });
});

it("daily retry keeps its response shape but never returns or logs raw failure text", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook", auto: false });
  const c = await world.conversation(ws, ch, { kind: "message", conv: { status: "error" } });
  const res = await daily(new NextRequest("http://x/api/cron/daily", { headers: { authorization: "Bearer cron" } }));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body[ws.slug].retried).toContainEqual({ id: c.conv.id, status: "error: service" });
  expect(JSON.stringify(body)).not.toContain(PRIVATE);
  expectSafe("cron", "daily", { workspace_count: 1 });
});

it("a failed backlog run is recorded and requeued without raw failure telemetry", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook", auto: false });
  const c = await world.conversation(ws, ch, { kind: "message", conv: { decision_reason: REASON.backlog } });
  expect(await processBacklog(ws, ch, Date.now() + 30_000)).toMatchObject({ ai: 1 });
  expect((await world.rows("conversations"))[0]).toMatchObject({ id: c.conv.id, status: "error" });
  expect((await world.rows("jobs"))[0]).toMatchObject({ status: "queued", type: "run_agent" });
  expectSafe("backlog", "conversation failed", { conversation: c.conv.id, error_kind: "service", retryable: true });
});

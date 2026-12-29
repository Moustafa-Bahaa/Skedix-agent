import { beforeEach, expect, it, vi } from "vitest";
import { newWorld, workOf, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { runAgent } from "../src/modules/agent/runtime";
import type { AnswerMessageTask } from "../src/modules/agent/context";
import type { ConversationRow, MessageRow } from "../src/shared/types";

type Line = Record<string, unknown>;
let lines: Line[];
const PRIVATE = "synthetic private customer sentence and contact reference fixture";

beforeEach(async () => {
  lines = [];
  for (const level of ["error", "warn", "log"] as const) vi.spyOn(console, level).mockImplementation((line) => {
    if (typeof line !== "string") return;
    try { lines.push(JSON.parse(line)); } catch { /* non-structured test output */ }
  });
  await newWorld();
});

async function task(): Promise<AnswerMessageTask> {
  const { ws, ch } = await world.setup({ auto: false, platform: "facebook" });
  const c = await world.conversation(ws, ch, { kind: "message", text: "synthetic question" });
  return { type: "answer_message", ws, channel: ch, conv: c.conv as unknown as ConversationRow,
    msg: c.msg as unknown as MessageRow, draftOnly: false, ownerActed: async () => false, ...(await workOf(ch, c.conv, c.msg)) };
}

const finished = () => lines.filter((l) => l.event === "finished" && (l.area === "agent" || l.area === "tool"));
function expectSafe() {
  const logs = finished();
  expect(logs.length).toBeGreaterThan(0);
  expect(JSON.stringify(logs)).not.toContain(PRIVATE);
  for (const line of logs) {
    expect(line).not.toHaveProperty("reason");
    expect(line).not.toHaveProperty("why");
  }
}

it("keeps provider failure text out of agent completion logs without changing retry behavior", async () => {
  const t = await task();
  world.onModel = async () => { throw Object.assign(new Error(PRIVATE), { status: 429 }); };
  await expect(runAgent(t)).rejects.toThrow(PRIVATE);
  expect(finished().find((l) => l.area === "agent")).toMatchObject({ ending: "failed", outcome: "error", error_kind: "service", retryable: true });
  expect((await world.rows("agent_executions"))[0]).toMatchObject({ status: "failed", error_kind: "service" });
  expect(world.sent).toHaveLength(0);
  expectSafe();
});

it("keeps model-backed tool failure text out of tool and agent completion logs", async () => {
  const t = await task();
  world.cls = { ...world.cls, category: "question" };
  world.onModel = async () => {
    if (world.modelCalls === 2) throw Object.assign(new Error(PRIVATE), { status: 503 });
  };
  await expect(runAgent(t)).rejects.toThrow(PRIVATE);
  expect(finished().find((l) => l.area === "tool" && l.tool === "generate_reply_draft")).toMatchObject({ ok: false, stage: "execution", code: "execution_failed", error_kind: "service", retryable: true });
  expect(finished().find((l) => l.area === "agent")).toMatchObject({ ending: "failed", error_kind: "service" });
  expect(world.sent).toHaveLength(0);
  expectSafe();
});

it("keeps normal completion telemetry and leaves draft behavior unchanged", async () => {
  const t = await task();
  world.cls = { ...world.cls, category: "question" };
  expect(await runAgent(t)).toMatchObject({ status: "pending_approval" });
  expect(finished().find((l) => l.area === "agent")).toMatchObject({ ending: "awaiting_approval", outcome: "pending_approval" });
  expect(finished().find((l) => l.area === "tool" && l.tool === "generate_reply_draft")).toMatchObject({ ok: true, outcome: "done" });
  expect(world.sent).toHaveLength(0);
  expectSafe();
});

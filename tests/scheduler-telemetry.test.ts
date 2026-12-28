import { beforeEach, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { NextRequest } from "next/server";
import { GET as daily } from "../src/app/api/cron/daily/route";
import { GET as sync } from "../src/app/api/cron/sync/route";

const PRIVATE = "synthetic scheduler private sentence fixture";
const COMMENT = "synthetic-external-comment-reference";
let lines: Record<string, unknown>[];
const request = (route: string) => new NextRequest(`http://x/api/cron/${route}`, { headers: { authorization: "Bearer cron" } });

beforeEach(async () => {
  lines = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line) => {
    if (typeof line !== "string") return;
    try { lines.push(JSON.parse(line)); } catch { /* non-structured test output */ }
  });
  await newWorld();
});

it("reports failed daily steps without exposing raw error detail", async () => {
  const { ws } = await world.setup({ auto: false });
  world.dbFault = (r) => r.method === "GET" && r.path === "conversations" ? "42501" : false;
  const res = await daily(request("daily"));
  expect(res.status).toBe(200);
  expect((await res.json())[ws.slug].retried).toEqual({ error: "database" });
  expect(lines).toEqual(expect.arrayContaining([expect.objectContaining({ area: "cron", event: "daily step failed", step: "retry_failed", workspace: ws.id, error_kind: "database", retryable: true, level: "error" })]));
  expect(world.sent).toHaveLength(0);
});

it("keeps individual daily retry failures visible without raw provider text", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook", auto: false });
  const c = await world.conversation(ws, ch, { kind: "message", conv: { status: "error" } });
  world.onModel = async () => { throw Object.assign(new Error(PRIVATE), { status: 503 }); };
  const res = await daily(request("daily"));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body[ws.slug].retried).toContainEqual({ id: c.conv.id, status: "error: service" });
  expect(lines).toEqual(expect.arrayContaining([expect.objectContaining({ area: "agent", event: "daily retry failed", error_kind: "service", retryable: true })]));
  expect(JSON.stringify([body, lines])).not.toContain(PRIVATE);
  expect(world.sent).toHaveLength(0);
});

it("the scheduled comment path records agent failures without raw text or external comment references", async () => {
  await world.setup({ auto: false });
  world.comments = [{ id: COMMENT, text: PRIVATE, at: new Date().toISOString() }];
  world.onModel = async () => { throw Object.assign(new Error(PRIVATE), { status: 503 }); };
  const res = await sync(request("sync"));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ran).toBeGreaterThan(0);
  expect(lines).toEqual(expect.arrayContaining([expect.objectContaining({ area: "sync", event: "comment failed", error_kind: "service", retryable: true })]));
  expect((await world.rows("messages")).map((m) => m.external_id)).toContain(COMMENT);
  expect((await world.rows("conversations"))[0].status).toBe("error");
  expect(JSON.stringify([body, lines])).not.toContain(PRIVATE);
  expect(JSON.stringify(lines)).not.toContain(COMMENT);
  expect(world.sent).toHaveLength(0);
});

it("the direct sync fallback returns only fixed error kinds and numeric telemetry", async () => {
  const { ws } = await world.setup({ auto: false });
  world.dbFault = (r) => /jobs/.test(r.path) && "PGRST205";
  world.metaFault = { code: 190, message: PRIVATE };
  const res = await sync(request("sync"));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.direct[ws.slug]).toHaveLength(1);
  expect(body.direct[ws.slug][0]).toMatchObject({ found: 0, handled: 0, error: "permission" });
  expect(body.direct[ws.slug][0]).not.toHaveProperty("failure");
  expect(lines).toEqual(expect.arrayContaining([expect.objectContaining({ area: "cron", event: "sync", mode: "direct", failed_channels: 1 })]));
  expect(JSON.stringify([body, lines])).not.toContain(PRIVATE);
  expect(world.sent).toHaveLength(0);
});

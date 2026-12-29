import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, bulk, decide, person, workspace, type Person } from "./helpers/people";
import { minutesAgo, newWorld, world } from "./helpers/world";

const h = vi.hoisted(() => ({ mode: "observe" as "observe" | "full", asked: [] as string[], pending: [] as Promise<unknown>[] }));
vi.mock("../src/config", async (orig) => ({ ...(await orig<object>()), processingMode: () => h.mode }));
/** The providers themselves. In observe mode, reaching one fails the test: silent() looks at what was asked. */
const spy = vi.hoisted(() => (name: string) => {
  const ask = async (args: { prompt: string; schema: { shape: Record<string, unknown> } }) => {
    h.asked.push(name);
    if (h.mode !== "full") throw new Error("a provider was asked in observe mode");
    return (await import("./helpers/world")).llmMock.fastStructured(args);
  };
  return { write: ask, fast: ask };
});
vi.mock("../src/lib/llm/gemini", () => ({ geminiProvider: spy("gemini") }));
vi.mock("../src/lib/llm/claude", () => ({ claudeProvider: spy("claude") }));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void h.pending.push(fn()) }));

import { GET as daily } from "../src/app/api/cron/daily/route";
import { GET as cron } from "../src/app/api/cron/sync/route";
import { POST as captions } from "../src/app/api/captions/route";
import { POST as plan } from "../src/app/api/plan/route";
import { POST as backfill } from "../src/app/api/quick-replies/backfill/route";
import { POST as reports } from "../src/app/api/reports/route";
import { POST as webhook } from "../src/app/api/webhooks/meta/route";
import { hideOnce } from "../src/lib/moderation";
import { autoKey, sendOnce } from "../src/lib/outbound";
import { resumeApproval } from "../src/modules/approvals/decisions";
import { generateWeeklyReport, runWeeklyReportIfDue } from "../src/modules/analytics/weekly-report";
import { enqueue, resumeEvent } from "../src/modules/events/engine";
import { enqueueJobs } from "../src/modules/jobs/queue";
import type { ChannelRow, WorkspaceRow } from "../src/shared/types";

type Row = Record<string, unknown>;
const PARKED = { status: "needs_owner", decision_reason: "observe: waiting for a person", error: null };
const quick = { quickReplies: [{ id: "q1", enabled: true, triggers: ["لينك", "1"], noWords: false, replies: ["اهو يا {name}"] }] };

const deliver = async (body: unknown) => {
  const raw = JSON.stringify(body);
  const res = await webhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  await Promise.all(h.pending.splice(0));
  return res.status;
};
const comments = (...all: [id: string, text: string][]) => ({
  object: "instagram", entry: [{ id: "ACC", changes: all.map(([id, text]) => ({ field: "comments", value: { id, text, from: { id: `U_${id}`, username: "ali" }, media: { id: "POST1" } } })) }],
});
const dm = (mid: string, text: string, at = Date.now()) => ({ object: "instagram", entry: [{ id: "ACC", messaging: [{ sender: { id: "U1" }, recipient: { id: "ACC" }, timestamp: at, message: { mid, text } }] }] });
const run = async (route: typeof cron) => (await route(new NextRequest("http://x/api/cron", { headers: { authorization: "Bearer cron" } }))).json();
const post = (body: object = {}) => new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(body) });
const conv = async (key = "C1") => (await world.rows("conversations")).find((c) => c.thread_key === key)!;
const outcomes = async (table: string, col = "status") => (await world.rows(table)).map((r) => r[col]);
/** Everything that ran as the scheduler would run it, more than once. */
const everyJob = async () => {
  for (let i = 0; i < 2; i++) {
    await run(cron);
    for (const j of (await world.rows("jobs")).filter((x) => x.status === "queued")) await world.patch("jobs", j.id, { run_at: minutesAgo(1) });
  }
  await run(daily);
};
/** Nobody outside heard from us, and no provider did. */
const silent = async () => {
  expect(h.asked).toEqual([]);
  expect(world.sent).toEqual([]);
  expect(world.hidden).toEqual([]);
  expect(await world.rows("llm_calls")).toEqual([]);
};

let ws: WorkspaceRow;
let ch: ChannelRow;
let owner: Person;
beforeEach(async () => {
  h.mode = "observe";
  h.asked.length = h.pending.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
  ({ ws, ch } = await world.setup({ auto: true, brand: quick })); // automatic replies are ON
  owner = await person(ws);
});

describe("what comes in", () => {
  it("a private message and a comment are stored for a person, and delivered twice they are stored once", async () => {
    for (let i = 0; i < 2; i++) {
      expect(await deliver(dm("m1", "عندكم توصيل؟"))).toBe(200);
      expect(await deliver(comments(["C1", "ازاي أبدأ؟"]))).toBe(200);
    }
    expect((await world.rows("messages")).map((m) => m.text).sort()).toEqual(["ازاي أبدأ؟", "عندكم توصيل؟"]);
    for (const key of ["U1", "C1"]) expect(await conv(key)).toMatchObject(PARKED);
    expect(await outcomes("inbound_events")).toEqual(["processed", "processed"]);
    expect(await outcomes("inbound_events", "result")).toEqual(["observed", "observed"]);
    expect([await world.rows("drafts"), await world.rows("agent_executions"), await world.rows("approval_requests")]).toEqual([[], [], []]);
    await silent();
  });

  it("the sync stores comments; a quick reply's word brings no reply; spam and wordless ones still close here only", async () => {
    world.comments = [["C1", "لينك"], ["C2", "1"], ["C3", "ازاي أبدأ؟"], ["C4", "❤️"]].map(([id, text]) => ({ id, text, at: minutesAgo(2) }));
    await run(cron);
    for (const key of ["C1", "C2", "C3"]) expect(await conv(key), key).toMatchObject(PARKED);
    expect((await conv("C4")).status).toBe("done");
    await everyJob();
    await silent();
  });

  it("a burst larger than one run leaves nothing waiting in the queue", async () => {
    world.comments = Array.from({ length: 70 }, (_, i) => ({ id: `B${i}`, text: i % 2 ? "لينك" : "سؤال مهم", at: minutesAgo(3) }));
    await run(cron);
    const all = await world.rows("conversations");
    expect(all).toHaveLength(70);
    expect(all.filter((c) => c.status !== "needs_owner")).toEqual([]);
    await silent();
  });

  it("what is only stored, by the sync, an import or a resumed event, is never left in the queue for full mode to find", async () => {
    await enqueue({ type: "comment", platform: "instagram", accountId: "ACC", externalId: "C1", postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text: "لينك", createdAt: minutesAgo(5) }, "import", { ws, channel: ch }, "backlog");
    expect(await conv("C1")).toMatchObject(PARKED);
    // Written down, but the database failed before it reached the inbox.
    world.dbFault = (r) => r.path === "rpc/record_inbound_message";
    await deliver(comments(["C2", "لينك"]));
    world.dbFault = null;
    const [e] = (await world.rows("inbound_events")).filter((x) => x.external_id === "C2");
    await world.patch("inbound_events", e.id, { next_attempt_at: minutesAgo(1) });
    expect(await resumeEvent(ws, e.id as string)).toBe("resumed");
    expect(await conv("C2")).toMatchObject(PARKED);
    h.mode = "full";
    await everyJob();
    for (const key of ["C1", "C2"]) expect(await conv(key)).toMatchObject(PARKED);
    await silent();
  });

  it("what the owner answered or closed is not opened again", async () => {
    await world.conversation(ws, ch, { key: "C1", conv: { status: "replied", decision_reason: null } });
    await world.conversation(ws, ch, { key: "C2", conv: { status: "done", decision_reason: "handled by owner" } });
    await everyJob();
    expect([(await conv("C1")).status, (await conv("C2")).status]).toEqual(["replied", "done"]);
  });
});

describe("work left from before", () => {
  it("the queue, failed conversations and their jobs go to the owner, once", async () => {
    const old = minutesAgo(60);
    await world.conversation(ws, ch, { key: "C1", text: "لينك", at: old, conv: { decision_reason: "backlog" } });
    await world.conversation(ws, ch, { key: "C2", text: "سؤال", at: old, conv: { decision_reason: "auto: waiting for business suite" } });
    const failed = await world.conversation(ws, ch, { key: "C3", text: "سؤال", at: old, conv: { status: "error", error: "429" } });
    await world.conversation(ws, ch, { key: "C4", text: "سؤال", at: old, conv: { status: "error", error: "429" } });
    await world.conversation(ws, ch, { key: "U9", kind: "message", text: "سؤال", at: old });
    await enqueueJobs([{ workspaceId: ws.id, type: "run_agent", payload: { conversationId: failed.conv.id, messageId: failed.msg.id } }]);
    await everyJob();
    for (const key of ["C1", "C2", "C3", "C4", "U9"]) expect(await conv(key), key).toMatchObject(PARKED);
    expect((await world.rows("jobs")).filter((j) => j.type === "run_agent").map((j) => j.status)).toEqual(["succeeded"]); // no second try
    expect(await world.rows("drafts")).toEqual([]);
    await silent();
  });

  it("the weekly report stops without counting as a failure", async () => {
    expect(await runWeeklyReportIfDue(ws)).toMatchObject({ written: false, paused: "observe mode" });
    await everyJob();
    expect((await world.rows("jobs")).filter((j) => j.type === "scheduled_report" && j.status !== "succeeded")).toEqual([]);
    await silent();
  });

  it("an approval given before, that nobody carried out, is not carried out by a job", async () => {
    h.mode = "full";
    await deliver(dm("m1", "ازاي أبدأ؟"));
    const [a] = await world.rows("approval_requests");
    await world.patch("approval_requests", a.id, { status: "approved", decided_by: owner.id, decided_at: minutesAgo(5) });
    h.mode = "observe";
    h.asked.length = 0;
    expect(await resumeApproval(ws, a.id as string)).toBe("cancelled");
    expect(world.sent).toEqual([]);
    expect(await outcomes("drafts")).toEqual(["pending"]); // still there for a person
  });

  it("a reply with an unknown outcome is not sent again", async () => {
    const { conv: c } = await world.conversation(ws, ch, { key: "C1", text: "سؤال", conv: PARKED });
    world.send = "accept_then_drop";
    world.readable = false;
    expect((await act(owner, c.id, { action: "reply", text: "أهلا" })).body.code).toBe("send_unknown");
    world.send = "ok";
    expect((await act(owner, c.id, { action: "reply", text: "أهلا" })).status).toBe(409);
    await everyJob();
    expect(world.sent).toHaveLength(1);
  });
});

describe("the doors", () => {
  it("nothing goes out or gets hidden without a person's name on it", async () => {
    const { conv: c, msg } = await world.conversation(ws, ch, { key: "C1", conv: PARKED });
    const at = { ws, channel: ch, conv: c as never, target: msg as never, text: "x" };
    const paused = { errorCode: "automation_disabled" };
    await expect(sendOnce({ ...at, kind: "auto_reply", key: autoKey(msg.id), actor: owner.id, approvedBy: owner.id })).rejects.toMatchObject(paused);
    await expect(sendOnce({ ...at, kind: "quick_reply", key: autoKey(msg.id) })).rejects.toMatchObject(paused);
    await expect(sendOnce({ ...at, kind: "owner_reply", key: "k" })).rejects.toMatchObject(paused); // the name of the kind proves nothing
    await expect(hideOnce({ ws, channel: ch, conv: c as never, commentId: "C1", actor: null })).rejects.toMatchObject(paused);
    expect(await world.rows("outbound_actions")).toEqual([]);
    await silent();
  });

  it("copilot, redraft, captions, plans, reports and the backfill say why, before any work", async () => {
    const { conv: c } = await world.conversation(ws, ch, { key: "C1", text: "لينك", conv: { status: "done", decision_reason: "auto: no words to answer" } });
    const meta = world.metaCalls;
    const asked: string[] = [];
    world.dbFault = (r) => (asked.push(r.path), false);
    for (const action of ["assist", "redraft"]) expect(await act(owner, c.id, { action })).toMatchObject({ status: 503, body: { code: "ai_disabled" } });
    // The session is the one act() left behind.
    for (const [route, body] of [[captions, { topic: "موضوع" }], [plan, {}], [reports, {}]] as const) {
      const res = await (route as typeof captions)(post(body));
      expect([res.status, (await res.json()).code]).toEqual([503, "ai_disabled"]);
    }
    const res = await backfill();
    expect([res.status, (await res.json()).code]).toEqual([503, "automation_disabled"]);
    await expect(generateWeeklyReport(ws)).rejects.toMatchObject({ errorCode: "ai_disabled" });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((p) => p.includes("count_hit"))).toEqual([]); // nobody's allowance is used up
    expect(world.metaCalls).toBe(meta);
    expect((await conv()).status).toBe("done");
    await silent();
  });
});

describe("what people do", () => {
  it("a person answers a message and a comment, once each, and hides a comment", async () => {
    await deliver(dm("m1", "عندكم توصيل؟"));
    await deliver(comments(["C1", "سؤال"], ["C2", "كلام"]));
    for (const key of ["U1", "C1"]) {
      const { id } = await conv(key);
      const twice = await Promise.all([1, 2].map(() => act(owner, id as string, { action: "reply", text: "أهلا بيك" })));
      expect(twice.filter((r) => r.status === 200)).toHaveLength(1);
      expect((await conv(key)).status).toBe("replied");
    }
    expect(world.sent.map((s) => s.target).sort()).toEqual(["C1", "U1"]);
    expect((await act(owner, (await conv("C2")).id as string, { action: "hide" })).status).toBe(200);
    expect(world.hidden.map((x) => x.target)).toEqual(["C2"]);
    expect(h.asked).toEqual([]);
  });

  it("another workspace's person can't, and the reply window still holds", async () => {
    await deliver(dm("m1", "سؤال"));
    const c = await conv("U1");
    const other = await person((await workspace("other")) as WorkspaceRow);
    expect((await act(other, c.id as string, { action: "reply", text: "x" })).status).toBe(404);
    expect((await bulk(other, { action: "reply", ids: [c.id], text: "x" })).body.done).toEqual([]);
    await world.patch("conversations", c.id, { last_inbound_at: minutesAgo(25 * 60) });
    expect((await act(owner, c.id as string, { action: "reply", text: "x" })).body.code).toBe("reply_window_closed");
    await silent();
  });

  /** A draft the agent wrote before the mode was switched. */
  const drafted = async () => {
    h.mode = "full";
    await deliver(dm("m1", "ازاي أبدأ؟", Date.now() - 5000));
    h.mode = "observe";
    h.asked.length = 0;
    const [[draft], [asked]] = [await world.rows("drafts"), await world.rows("approval_requests")];
    expect([draft.status, asked.status]).toEqual(["pending", "pending"]);
    return { draft, asked, id: (await conv("U1")).id as string };
  };

  it.each(["request", "inbox"])("a draft from before can still be approved from the %s", async (from) => {
    const a = await drafted();
    const r = from === "request"
      ? await decide(owner, a.asked.id as string, { decision: "approve", fingerprint: a.asked.fingerprint })
      : await act(owner, a.id, { action: "reply", text: a.draft.text, draftId: a.draft.id });
    expect(r.status).toBe(200);
    expect(world.sent.map((s) => s.text)).toEqual([a.draft.text]);
    expect([await outcomes("drafts"), await outcomes("approval_requests")]).toEqual([["sent"], ["executed"]]);
  });

  it.each(["request", "inbox"])("but not from the %s after the person wrote again: it stays on record, and one's own words go out", async (from) => {
    const a = await drafted();
    await deliver(dm("m2", "لا خلاص، عايز ألغي"));
    expect(await conv("U1")).toMatchObject(PARKED);
    if (from === "request") {
      const r = await decide(owner, a.asked.id as string, { decision: "approve", fingerprint: a.asked.fingerprint });
      expect(r.body).toMatchObject({ status: "cancelled", note: "the person wrote again since" });
    } else expect((await act(owner, a.id, { action: "reply", text: a.draft.text, draftId: a.draft.id })).body.code).toBe("draft_changed");
    expect(world.sent).toEqual([]);
    expect(await outcomes("drafts")).toEqual(["pending"]);
    expect((await act(owner, a.id, { action: "reply", text: "تمام، لغيناه" })).status).toBe(200);
    expect(world.sent.map((s) => s.text)).toEqual(["تمام، لغيناه"]);
    expect(h.asked).toEqual([]);
  });
});

describe("back to full", () => {
  it("nothing that came in meanwhile is worked on, answered or drafted; what comes next is", async () => {
    world.comments = [{ id: "C1", text: "لينك", at: minutesAgo(3) }, { id: "C2", text: "ازاي أبدأ؟", at: minutesAgo(3) }];
    await run(cron);
    await deliver(dm("m1", "سؤال"));
    await deliver(comments(["C3", "لينك"]));
    await everyJob();
    const before = await world.rows("conversations");

    h.mode = "full";
    await everyJob();
    await everyJob();
    expect(await world.rows("conversations")).toEqual(before);
    expect(await world.rows("drafts")).toEqual([]);
    await silent();

    await deliver(comments(["C9", "لينك"]));
    await deliver(comments(["C10", "ازاي أبدأ؟"]));
    expect(world.sent.map((s) => s.target)).toContain("C9");
    expect(h.asked.length).toBeGreaterThan(0);
    // An old one only when a person asks for it by name.
    expect((await act(owner, (await conv("C2")).id as string, { action: "redraft" })).status).toBe(200);
    expect((await world.rows("drafts")).filter((d) => d.conversation_id === before.find((c) => c.thread_key === "C2")!.id)).toHaveLength(1);
  });
});

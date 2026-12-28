import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { GET as cronDaily, maxDuration as dailyLimit } from "../src/app/api/cron/daily/route";
import { GET as cronSync, maxDuration as syncLimit } from "../src/app/api/cron/sync/route";
import { NextRequest } from "next/server";
import { claimJobs, purgeJobs, settleJob } from "../src/lib/job-store";
import { updateChannel } from "../src/lib/db";
import { syncWorkspace } from "../src/lib/sync";
import { approve } from "../src/modules/approvals/decisions";
import { requestAction } from "../src/modules/approvals/requests";
import { handleEvent } from "../src/modules/events/engine";
import { HANDLERS } from "../src/modules/jobs/handlers";
import { JobError, jobRow, LEASE_SECONDS, retryDelay, type JobSpec } from "../src/modules/jobs/job";
import { cancelJob, jobsOf, retryJob } from "../src/modules/jobs/manage";
import { enqueueJobs } from "../src/modules/jobs/queue";
import { enqueueDue } from "../src/modules/jobs/schedule";
import { runJobs } from "../src/modules/jobs/worker";
import { tellOwner } from "../src/modules/notifications/owner";
import type { ChannelRow, ConversationRow, IncomingComment, JobRow, MessageRow, WorkspaceRow } from "../src/shared/types";

type Row = Record<string, unknown>;
const ME = "00000000-0000-4000-8000-000000000001";
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const soon = (s = 30) => Date.now() + s * 1000;
const jobs = async () => (await world.rows("jobs")) as unknown as JobRow[];
const conv = async () => (await world.rows("conversations"))[0];
const agentJob = (ws: WorkspaceRow, n = 1, o: Partial<JobSpec> = {}) => ({ workspaceId: ws.id, type: "run_agent", payload: { conversationId: uid(n), messageId: uid(n) }, ...o }) as JobSpec;
const notice = (ws: WorkspaceRow, n = 1) => ({ workspaceId: ws.id, type: "send_notification", payload: { about: "needs_owner", conversationId: uid(n) } }) as JobSpec;
const comment = (id: string, text = "جامد"): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text, createdAt: new Date().toISOString(),
});
/** Handlers that do `run` whatever the type is. */
const all = (run: (ws: WorkspaceRow, p: Row, o: { deadline: number }) => Promise<unknown>) => Object.fromEntries(Object.keys(HANDLERS).map((k) => [k, run])) as unknown as typeof HANDLERS;
/** Everything that waits is due now. */
const forward = async () => { for (const j of await jobs()) if (j.status === "queued") await world.patch("jobs", j.id, { run_at: minutesAgo(1) }); };
const other = async () => (await world.insert("workspaces", { slug: "other", name: "O", brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;
const cron = (route: typeof cronSync, url = "http://x/api/cron/sync") => route(new NextRequest(url, { headers: { authorization: "Bearer cron" } })).then((r) => r.json());

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
});

describe("a job", () => {
  it("is written with its type's rules, holds ids only, and refuses anything else", async () => {
    const { ws } = await world.setup();
    const [j] = await enqueueJobs([agentJob(ws)]);
    expect(j).toMatchObject({ status: "queued", priority: 50, attempts: 0, max_attempts: 5, concurrency_key: `workspace:${ws.id}`, workspace_id: ws.id });
    for (const payload of [{}, { conversationId: "x", messageId: uid(1) }, { conversationId: uid(1), messageId: uid(1), text: "كلام" }]) expect(() => jobRow({ workspaceId: ws.id, type: "run_agent", payload } as never)).toThrow();
  });

  it("asked for twice, or by many at once, is one job; after it is done it may come again", async () => {
    const { ws } = await world.setup();
    const added = await Promise.all(Array.from({ length: 8 }, () => enqueueJobs([agentJob(ws), agentJob(ws), agentJob(ws, 2)])));
    expect(added.flat()).toHaveLength(2);
    await runJobs(soon(), all(async () => "ok"));
    expect(await enqueueJobs([agentJob(ws)])).toHaveLength(1);
  });

  it("with `once` never comes again", async () => {
    const { ws } = await world.setup();
    expect(await enqueueJobs([agentJob(ws, 1, { once: true })])).toHaveLength(1);
    await runJobs(soon(), all(async () => "ok"));
    expect(await enqueueJobs([agentJob(ws, 1, { once: true })])).toHaveLength(0);
  });

  it("waits longer after every failure, up to a limit, and never less than it was told", () => {
    const waits = [1, 2, 3, 4, 5, 9].map((n) => retryDelay("run_agent", n, {}, 0) / 60_000);
    expect(waits).toEqual([5, 10, 20, 40, 80, 120]);
    expect(retryDelay("run_agent", 1, {}, 1)).toBe(6 * 60_000);
    expect(retryDelay("run_agent", 1, { waitMs: 20 * 60_000 }, 0)).toBe(20 * 60_000);
  });
});

describe("the worker", () => {
  it("runs what is due, in order of priority, and keeps what happened", async () => {
    const { ws } = await world.setup();
    const seen: string[] = [];
    await enqueueJobs([agentJob(ws), { workspaceId: ws.id, type: "scheduled_report", payload: { slot: "s" } }, { workspaceId: ws.id, type: "process_event", payload: { eventId: uid(1) } }, agentJob(ws, 2, { runAt: new Date(soon(600)) })]);
    const sum = await runJobs(soon(), all(async (_w, p) => (seen.push(Object.keys(p)[0]), "done")));
    expect(seen).toHaveLength(3);
    expect(seen.indexOf("eventId")).toBeLessThan(seen.indexOf("conversationId")); // heavy work of one workspace, by priority
    expect(sum).toEqual({ ran: 3, succeeded: 3, retried: 0, failed: 0 });
    const done = (await jobs()).find((j) => j.type === "run_agent" && j.status === "succeeded")!;
    expect(done).toMatchObject({ attempts: 1, result: "done", locked_by: null, history: [{ n: 1, outcome: "succeeded", ms: expect.any(Number) }] });
    expect((await jobs()).filter((j) => j.status === "queued")).toHaveLength(1);
  });

  it("a job that waited long enough goes before a more important new one", async () => {
    const { ws } = await world.setup();
    const [old] = await enqueueJobs([{ workspaceId: ws.id, type: "scheduled_report", payload: { slot: "s" } }]);
    await world.patch("jobs", old.id, { run_at: minutesAgo(60) });
    await enqueueJobs([agentJob(ws)]);
    expect((await claimJobs(uid(9), 1, 60))[0].type).toBe("scheduled_report");
  });

  it("tries again what may work later, and gives up after the last try", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws)]);
    const fail = all(async () => { throw new Error("busy"); });
    for (let n = 1; n <= 5; n++) {
      const before = Date.now();
      expect(await runJobs(soon(), fail)).toMatchObject(n < 5 ? { retried: 1 } : { failed: 1 });
      const [j] = await jobs();
      expect(j).toMatchObject({ status: n < 5 ? "queued" : "failed", attempts: n, error: "busy" });
      if (n < 5) expect(Date.parse(j.run_at) - before).toBeGreaterThanOrEqual(retryDelay("run_agent", n, {}, 0) - 50);
      expect(await runJobs(soon(), fail)).toMatchObject({ ran: 0 }); // not before its time
      await forward();
    }
    expect((await jobs())[0].history.map((h) => h.outcome)).toEqual(["retry", "retry", "retry", "retry", "failed"]);
  });

  it("doesn't try again what can't work", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws), agentJob(ws, 2)]);
    let n = 0;
    await runJobs(soon(), all(async () => { throw n++ ? Object.assign(new Error("no access"), { status: 403 }) : new JobError({ kind: "refused", retryable: false, message: "no" }); }));
    expect((await jobs()).map((j) => [j.status, j.attempts, j.error_kind]).sort()).toEqual([["failed", 1, "permission"], ["failed", 1, "refused"]]);
  });

  it("many workers at once: each job runs once, and heavy ones of a workspace one at a time", async () => {
    const { ws } = await world.setup();
    const two = await other();
    await enqueueJobs([...Array.from({ length: 6 }, (_, i) => agentJob(ws, i + 1)), ...Array.from({ length: 6 }, (_, i) => agentJob(two, i + 1)), ...Array.from({ length: 6 }, (_, i) => notice(ws, i + 1))]);
    const ran: string[] = [];
    const now = new Map<string, number>();
    let together = 0;
    const h = all(async (w, p) => {
      const heavy = "messageId" in p;
      const key = heavy ? w.id : "light";
      now.set(key, (now.get(key) ?? 0) + 1);
      if (heavy) expect(now.get(key)).toBe(1);
      together = Math.max(together, [...now.values()].reduce((a, b) => a + b));
      await new Promise((r) => setTimeout(r, 15));
      now.set(key, now.get(key)! - 1);
      ran.push(w.id + JSON.stringify(p));
    });
    await Promise.all([1, 2, 3, 4].map(() => runJobs(soon(), h)));
    // A worker that found nothing free may have left early; whatever remains is taken by the next.
    await runJobs(soon(), h);
    expect(ran).toHaveLength(18);
    expect(new Set(ran).size).toBe(18);
    expect(together).toBeGreaterThan(1);
    expect((await jobs()).every((j) => j.status === "succeeded" && j.attempts === 1)).toBe(true);
  });

  it("takes nothing new when its time is nearly up", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws)]);
    expect(await runJobs(soon(5), all(async () => "ok"))).toMatchObject({ ran: 0 });
    expect((await jobs())[0]).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("a type or payload from another version of the code fails, and the rest goes on", async () => {
    const { ws } = await world.setup();
    const [a] = await enqueueJobs([agentJob(ws), agentJob(ws, 2)]);
    await world.patch("jobs", a.id, { type: "constructor" });
    expect(await runJobs(soon())).toMatchObject({ ran: 2, failed: 1, succeeded: 1 });
    const [c] = await enqueueJobs([agentJob(ws, 3)]);
    await world.patch("jobs", c.id, { payload: { conversationId: uid(3) } });
    const run = vi.fn(async () => "ok");
    expect(await runJobs(soon(), all(run))).toMatchObject({ failed: 1 }); // at once: it will never fit
    expect(run).not.toHaveBeenCalled();
  });
});

describe("a worker that dies", () => {
  it("in the middle of the weekly report doesn't keep comments waiting", async () => {
    const { ws, ch } = await world.setup();
    await enqueueJobs([{ workspaceId: ws.id, type: "scheduled_report", payload: { slot: "s" } }]);
    expect(await claimJobs(uid(9), 1, 360)).toHaveLength(1); // and never heard of again
    await enqueueJobs([{ workspaceId: ws.id, type: "sync_comments", payload: { channelId: ch.id } }]);
    expect(await runJobs(soon(), all(async () => "ok"))).toMatchObject({ ran: 1, succeeded: 1 });
  });

  it("loses nothing: the job is taken back after its lease, and the try is on record", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws)]);
    const [taken] = await claimJobs(uid(1), 1, 60);
    expect(await runJobs(soon(), all(async () => "ok"))).toMatchObject({ ran: 0 }); // still its own
    await world.patch("jobs", taken.id, { lease_until: minutesAgo(1) });
    expect(await runJobs(soon(), all(async () => "ok"))).toMatchObject({ succeeded: 1 });
    expect((await jobs())[0]).toMatchObject({ attempts: 2, history: [{ n: 1, outcome: "interrupted" }, { n: 2, outcome: "succeeded" }] });
  });

  it("a job that kills every worker is given up", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws)]);
    for (let i = 0; i < 5; i++) {
      const [j] = await claimJobs(uid(i), 1, 60);
      await world.patch("jobs", j.id, { lease_until: minutesAgo(1) });
    }
    expect(await claimJobs(uid(9), 1, 60)).toEqual([]);
    expect((await jobs())[0]).toMatchObject({ status: "failed", attempts: 5, error_kind: "interrupted" });
  });

  it("one that comes back too late can't overwrite what happened since", async () => {
    const { ws } = await world.setup();
    await enqueueJobs([agentJob(ws)]);
    const [old] = await claimJobs(uid(1), 1, 60);
    await world.patch("jobs", old.id, { lease_until: minutesAgo(1) });
    await claimJobs(uid(2), 1, 60);
    expect(await settleJob(old, { status: "failed", history: [] })).toBe(false);
    expect((await jobs())[0]).toMatchObject({ status: "running", locked_by: uid(2) });
  });

  it("the database failing at any moment never loses a job", async () => {
    for (const path of ["rpc/claim_jobs", "jobs", "workspaces"]) {
      await newWorld();
      const { ws } = await world.setup();
      await enqueueJobs([agentJob(ws)]);
      world.dbFault = (r) => r.path === path;
      await runJobs(soon(), all(async () => "ok")).catch(() => {});
      world.dbFault = null;
      for (const j of await jobs()) if (j.status === "running") await world.patch("jobs", j.id, { lease_until: minutesAgo(1) });
      await forward();
      await runJobs(soon(), all(async () => "ok"));
      expect((await jobs()).map((j) => j.status), path).toEqual(["succeeded"]);
    }
  }, 60_000);
});

describe("people", () => {
  it("cancel a waiting job at once, and a running one after this try", async () => {
    const { ws } = await world.setup();
    const [a, b] = [(await enqueueJobs([agentJob(ws)]))[0], (await enqueueJobs([agentJob(ws, 2)]))[0]];
    expect(await cancelJob(ws, a.id, ME)).toMatchObject({ status: "cancelled" });
    const sum = await runJobs(soon(), all(async () => { await cancelJob(ws, b.id, ME); throw new Error("busy"); }));
    expect(sum).toEqual({ ran: 1, succeeded: 0, retried: 0, failed: 0 });
    expect((await jobs()).map((j) => j.status)).toEqual(["cancelled", "cancelled"]);
    await expect(cancelJob(ws, b.id, ME)).rejects.toMatchObject({ status: 409 });
  });

  it("try a failed one again, unless the same work is waiting", async () => {
    const { ws } = await world.setup();
    const [a] = await enqueueJobs([agentJob(ws)]);
    await expect(retryJob(ws, a.id, ME)).rejects.toMatchObject({ status: 409 });
    await runJobs(soon(), all(async () => { throw new JobError({ kind: "refused", retryable: false, message: "no" }); }));
    expect(await jobsOf(ws, "failed")).toHaveLength(1);
    expect(await retryJob(ws, a.id, ME)).toMatchObject({ status: "queued", attempts: 0 });
    await runJobs(soon(), all(async () => { throw new JobError({ kind: "refused", retryable: false, message: "no" }); }));
    await enqueueJobs([agentJob(ws)]);
    await expect(retryJob(ws, a.id, ME)).rejects.toMatchObject({ status: 409 });
  });

  it("of another workspace see and change nothing", async () => {
    const { ws } = await world.setup();
    const two = await other();
    const [a] = await enqueueJobs([agentJob(ws)]);
    expect(await jobsOf(two, null)).toEqual([]);
    for (const act of [cancelJob, retryJob]) for (const id of [a.id, "x"]) await expect(act(two, id, ME)).rejects.toMatchObject({ status: 404 });
    expect((await jobs())[0].status).toBe("queued");
  });

  it("old records are dropped, waiting jobs never", async () => {
    const { ws } = await world.setup();
    const add = (n: number, status: string, days: number | null) => world.insert("jobs", { workspace_id: ws.id, type: "run_agent", dedupe_key: `k${n}`, max_attempts: 5, status, run_at: minutesAgo(99 * 1440), finished_at: days === null ? null : minutesAgo(days * 1440) });
    await add(1, "succeeded", 4); await add(2, "succeeded", 1); await add(3, "failed", 4); await add(4, "failed", 31); await add(5, "queued", null);
    await purgeJobs();
    expect((await jobs()).map((j) => j.dedupe_key).sort()).toEqual(["k2", "k3", "k5"]);
  });
});

describe("the agent", () => {
  it("fails on a message for a while: a job answers it later, without waiting for tomorrow", async () => {
    await world.setup({ auto: false });
    world.onModel = async () => { throw Object.assign(new Error("quota"), { status: 429 }); };
    await handleEvent(comment("C1")).catch(() => {});
    const [j] = await jobs();
    expect(j).toMatchObject({ type: "run_agent", status: "queued" });
    expect(Date.parse(j.run_at) - Date.now()).toBeGreaterThan(9 * 60_000); // as long as a quota needs
    expect((await conv()).status).toBe("error");
    await forward();
    expect(await runJobs(soon())).toMatchObject({ retried: 1 });
    expect(await jobs()).toHaveLength(1);
    world.onModel = null;
    await forward();
    expect(await runJobs(soon())).toMatchObject({ succeeded: 1 });
    expect((await conv()).status).toBe("pending_approval");
    expect((await jobs())[0].history).toHaveLength(2);
    expect((await world.rows("inbound_events"))[0]).toMatchObject({ status: "processed", result: "pending_approval" });
  });

  it("no job for what can't work, and none is needed once the owner answered", async () => {
    await world.setup({ auto: false });
    world.onModel = async () => { throw Object.assign(new Error("key"), { status: 401 }); };
    await handleEvent(comment("C1")).catch(() => {});
    expect(await jobs()).toHaveLength(0);
    world.onModel = async () => { throw new Error("odd"); };
    await handleEvent(comment("C2")).catch(() => {});
    await world.patch("conversations", (await world.rows("conversations"))[1].id, { status: "replied" });
    world.onModel = null;
    const calls = world.modelCalls;
    await forward();
    expect(await runJobs(soon())).toMatchObject({ succeeded: 1 });
    expect((await jobs())[0].result).toBe("dealt with already");
    expect(world.modelCalls).toBe(calls);
  });

  it("leaves an older message alone when a newer one failed too: that one has its own job", async () => {
    const { ws } = await world.setup({ auto: false });
    world.onModel = async () => { throw new Error("busy"); };
    await handleEvent(comment("C1")).catch(() => {});
    await world.insert("messages", { conversation_id: (await conv()).id, workspace_id: ws.id, direction: "in", sent_by: "contact", external_id: "C1b", text: "تاني", created_at: new Date(Date.now() + 1000).toISOString() });
    world.onModel = null;
    await forward();
    await runJobs(soon());
    expect((await jobs())[0].result).toBe("there is a newer message");
    expect(await world.rows("drafts")).toHaveLength(0);
  });

  it("the job, the daily retry and a second worker together send one reply", async () => {
    const { ws } = await world.setup({ auto: true });
    world.onModel = async () => { throw new Error("busy"); };
    await handleEvent(comment("C1")).catch(() => {});
    world.onModel = null;
    world.sendDelay = 30;
    await forward();
    const { retryFailed } = await import("../src/lib/agent");
    await Promise.all([runJobs(soon()), runJobs(soon()), retryFailed(ws)]);
    expect(world.sent).toHaveLength(1);
  });
});

describe("events and notices", () => {
  it("an event that could not be stored is stored by its job", async () => {
    await world.setup({ auto: false });
    world.dbFault = (r) => r.path === "rpc/record_inbound_message";
    await expect(handleEvent(comment("C1"))).rejects.toThrow();
    world.dbFault = null;
    expect(await jobs()).toMatchObject([{ type: "process_event", status: "queued" }]);
    await forward();
    expect(await runJobs(soon())).toMatchObject({ succeeded: 1 });
    expect((await world.rows("messages")).map((m) => m.external_id)).toEqual(["C1"]);
    expect(await conv()).toMatchObject({ status: "new", decision_reason: "backlog" });
  });

  it("an event of another workspace can't be reached through a job", async () => {
    await world.setup({ auto: false });
    world.dbFault = (r) => r.path === "rpc/record_inbound_message";
    await handleEvent(comment("C1")).catch(() => {});
    world.dbFault = null;
    const [e] = await world.rows("inbound_events");
    await world.patch("jobs", (await jobs())[0].id, { status: "cancelled" }); // its own workspace's
    const two = await other();
    await enqueueJobs([{ workspaceId: two.id, type: "process_event", payload: { eventId: String(e.id) } }]);
    await runJobs(soon());
    expect((await jobs()).find((j) => j.workspace_id === two.id)!.result).toBe("finished already");
    expect(await world.rows("messages")).toHaveLength(0);
  });

  it("a notice Telegram didn't take arrives later; to a blocked bot it isn't repeated", async () => {
    const { ws, ch } = await world.setup();
    await world.patch("workspaces", ws.id, { telegram_chat_id: "42" });
    const linked = { ...ws, telegram_chat_id: "42" };
    const c = await world.conversation(ws, ch, { conv: { status: "needs_owner", category: "complaint" }, text: "وحش" });
    const say = () => tellOwner(linked, { about: "needs_owner", conversationId: c.conv.id });
    world.telegramFault = { status: 403, description: "bot was blocked" };
    await expect(say()).rejects.toThrow("blocked");
    expect(await jobs()).toHaveLength(0);
    world.telegramFault = { status: 502, description: "Bad Gateway" };
    await expect(say()).rejects.toThrow();
    world.telegramFault = null;
    await forward();
    await runJobs(soon());
    expect(world.telegram).toHaveLength(1);
    expect(world.telegram[0]).toContain("شكوى");
    expect(JSON.stringify((await jobs())[0])).not.toContain("وحش");
  });

  it("a notice about something dealt with meanwhile is not sent", async () => {
    const { ws, ch } = await world.setup();
    await world.patch("workspaces", ws.id, { telegram_chat_id: "42" });
    const c = await world.conversation(ws, ch, { conv: { status: "replied" } });
    await enqueueJobs([{ workspaceId: ws.id, type: "send_notification", payload: { about: "needs_owner", conversationId: c.conv.id } }]);
    await runJobs(soon());
    expect(world.telegram).toHaveLength(0);
    expect((await jobs())[0].result).toBe("nothing to tell");
  });
});

describe("approved actions", () => {
  async function approved() {
    const { ws, ch } = await world.setup();
    await world.insert("workspace_members", { workspace_id: ws.id, user_id: ME, role: "owner" });
    const c = await world.conversation(ws, ch, { draft: "تمام", conv: { status: "pending_approval" } });
    const a = await requestAction(
      { ws, channel: ch as ChannelRow, conv: c.conv as unknown as ConversationRow, msg: c.msg as unknown as MessageRow },
      { tool: "reply_to_instagram_comment", input: { text: "تمام" }, content: "تمام", reason: "r", risk: { level: "low", reasons: [] }, permissions: ["reply:send"], draftId: c.draft!.id },
    );
    return { ws, a };
  }
  it("one whose server went down is carried out by its job, once", async () => {
    const { ws, a } = await approved();
    await world.patch("approval_requests", a.id, { status: "approved", decided_by: ME });
    await enqueueJobs([{ workspaceId: ws.id, type: "execute_approval", payload: { approvalId: a.id } }]);
    await Promise.all([runJobs(soon()), approve(ws, a.id, a.fingerprint, { id: ME, role: "owner" }).catch(() => {})]);
    expect(world.sent).toHaveLength(1);
    expect((await world.rows("approval_requests"))[0].status).toBe("executed");
  });
  it("one carried out at once leaves no job waiting, and one that expired is not carried out", async () => {
    const { ws, a } = await approved();
    await approve(ws, a.id, a.fingerprint, { id: ME, role: "owner" });
    expect((await jobs()).map((j) => j.status)).toEqual(["cancelled"]);
    await newWorld();
    const b = await approved();
    await world.patch("approval_requests", b.a.id, { status: "approved", decided_by: ME, expires_at: minutesAgo(1) });
    await enqueueJobs([{ workspaceId: b.ws.id, type: "execute_approval", payload: { approvalId: b.a.id } }]);
    await runJobs(soon());
    expect(world.sent).toHaveLength(0);
    expect((await jobs())[0].result).toBe("expired");
  });
});

describe("the schedule", () => {
  it("leaves room for a long job taken late, and ends before its lease does", () => {
    for (const limit of [syncLimit, dailyLimit]) {
      expect(limit).toBeGreaterThanOrEqual(240); // the report needs minutes, and may start near the end
      expect(limit).toBeLessThan(LEASE_SECONDS);
    }
  });

  const at = (iso: string) => ({ sync: false, now: new Date(iso) });
  const kinds = async () => (await jobs()).map((j) => j.type).sort();

  it("each time that comes is one job, however often and however late we are called", async () => {
    await world.setup();
    await enqueueDue(at("2026-12-26T07:59:00Z")); // Saturday, a minute before 10:00 in Cairo
    expect(await kinds()).toEqual(["refresh_channel"]);
    await Promise.all([1, 2, 3].map(() => enqueueDue(at("2026-12-26T08:01:00Z"))));
    expect(await kinds()).toEqual(["refresh_channel", "scheduled_report"]);
    for (const j of await jobs()) await world.patch("jobs", j.id, { status: "succeeded", finished_at: new Date().toISOString() });
    await enqueueDue(at("2026-12-26T20:00:00Z"));
    expect(await jobs()).toHaveLength(2); // done, and not again
    await enqueueDue(at("2026-12-27T08:00:00Z"));
    expect(await kinds()).toEqual(["refresh_channel", "refresh_channel", "scheduled_report"]);
  });

  it("a time missed by days is left out", async () => {
    await world.setup();
    await enqueueDue(at("2026-12-30T12:00:00Z"));
    expect(await kinds()).toEqual(["refresh_channel"]);
  });

  it("the scheduler's call reads new comments, and overlapping calls read them once", async () => {
    await world.setup({ auto: false });
    await world.insert("jobs", { workspace_id: (await world.rows("workspaces"))[0].id, type: "scheduled_report", dedupe_key: "x", max_attempts: 1, status: "cancelled" });
    world.comments = [{ id: "C1", text: "جامد", at: new Date().toISOString() }];
    const out = await Promise.all([cron(cronSync), cron(cronSync)]);
    expect(out.reduce((n, o) => n + (o.ran ?? 0), 0)).toBeGreaterThan(0);
    expect((await world.rows("messages")).map((m) => m.external_id)).toEqual(["C1"]);
    expect((await jobs()).filter((j) => j.type === "sync_comments" && j.status === "succeeded").length).toBeGreaterThan(0);
    const [ok] = (await jobs()).filter((j) => j.type === "sync_comments");
    expect(ok.result).toMatchObject({ found: 1, handled: 1 });
  });

  it("Meta asking for a break is given one: by the scheduler and by the open inbox", async () => {
    const { ws } = await world.setup({ auto: false });
    world.metaFault = { code: 4, message: "Application request limit reached" };
    await cron(cronSync);
    const sync = async () => (await jobs()).find((j) => j.type === "sync_comments")!;
    expect(await sync()).toMatchObject({ status: "queued", error_kind: "rate_limited", attempts: 1 });
    expect(Date.parse((await sync()).run_at) - Date.now()).toBeGreaterThan(19 * 60_000);
    world.metaFault = null;
    const calls = world.metaCalls;
    await cron(cronSync);
    expect(await syncWorkspace(ws)).toEqual([]);
    expect(world.metaCalls).toBe(calls);
    await forward();
    await cron(cronSync);
    expect((await sync()).status).toBe("succeeded");
  });

  it("the nightly refresh follows a renamed account, and says when the connection is gone", async () => {
    const { ws, ch } = await world.setup();
    const refresh = async (slot: string) => { await enqueueJobs([{ workspaceId: ws.id, type: "refresh_channel", payload: { channelId: ch.id, slot } }]); await runJobs(soon()); };
    world.account = { name: "BB Tech", username: "bbtech_ar" };
    await refresh("1");
    expect(await getChannel(ch.id)).toMatchObject({ name: "bbtech_ar", username: "bbtech_ar", error: null });
    world.metaFault = { code: 190, message: "token expired" };
    await refresh("2");
    expect((await getChannel(ch.id)).error).toContain("token expired");
    expect((await jobs()).at(-1)).toMatchObject({ status: "failed", error_kind: "permission", attempts: 1 });
    world.metaFault = null;
    await refresh("3");
    expect((await getChannel(ch.id)).error).toBeNull();
    await updateChannel(ch.id, { status: "disconnected" });
    await refresh("4");
    expect((await jobs()).at(-1)!.result).toBe("the channel is not connected");
  });
});

describe("without the new table (migration 0011 not run)", () => {
  it("comments are read, failures are marked, and the daily call still works", async () => {
    await world.setup({ auto: false });
    world.comments = [{ id: "C1", text: "جامد", at: new Date().toISOString() }];
    world.dbFault = (r) => /jobs/.test(r.path) && "PGRST205"; // what PostgREST says about a table that isn't there
    expect(await cron(cronSync)).toHaveProperty("direct");
    expect((await conv()).status).toBe("pending_approval");
    world.onModel = async () => { throw new Error("busy"); };
    await handleEvent(comment("C2")).catch(() => {});
    expect((await world.rows("conversations"))[1].status).toBe("error");
    world.onModel = null;
    const daily = await cron(cronDaily, "http://x/api/cron/daily");
    expect(daily.jobs).toHaveProperty("direct");
    expect((await world.rows("conversations"))[1].status).toBe("pending_approval");
  }, 60_000);
});

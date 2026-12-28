import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";
import { act, person } from "./helpers/people";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));

import { POST as metaWebhook } from "../src/app/api/webhooks/meta/route";
import { claimJobs, claimSyncOf } from "../src/lib/job-store";
import { REPLY_READS } from "../src/lib/meta/comments";
import { closeAnsweredElsewhere } from "../src/lib/sync";
import { platformOf } from "../src/modules/integrations";
import { refreshFromPlatform } from "../src/modules/jobs/refresh";
import { enqueueJobs } from "../src/modules/jobs/queue";
import { enqueueDue } from "../src/modules/jobs/schedule";
import { tick } from "../src/modules/jobs/tick";
import { runJobs } from "../src/modules/jobs/worker";
import type { ChannelRow, WorkspaceRow } from "../src/shared/types";

/** What a sync costs, that only one runs at a time, and that saving calls loses nothing and answers nobody twice. */

const soon = () => Date.now() + 40_000;
const jobs = async (type = "sync_comments") => (await world.rows("jobs")).filter((j) => j.type === type);
const inbound = async () => (await world.rows("messages")).filter((m) => m.direction === "in").map((m) => m.external_id).sort();
const conv = async (id: unknown) => (await world.rows("conversations")).find((c) => c.id === id)!;
/** As if the last sync was long ago. */
const later = async () => { for (const j of await jobs()) await world.patch("jobs", j.id, { created_at: minutesAgo(20) }); };
const forward = async () => { for (const j of await world.rows("jobs")) if (j.status === "queued") await world.patch("jobs", j.id, { run_at: minutesAgo(1) }); };
const outside = (target: string, text = "رديت من الموبايل", at = minutesAgo(1)) => world.sent.push({ id: `OUT_${target}`, target, text, at });

let ws: WorkspaceRow;
let ch: ChannelRow;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
  ({ ws, ch } = await world.setup({ auto: false }));
  await world.patch("channels", ch.id, { synced_at: minutesAgo(6) });
  // The weekly report and the nightly refresh are other work: out of the way, whatever day it is.
  await enqueueDue({ sync: false });
  await runJobs(soon());
  Object.assign(world, { metaCalls: 0, modelCalls: 0 });
});
const waiting = async (n: number) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await world.conversation(ws, ch, { key: `T${i}`, at: minutesAgo(100 + i), conv: { status: "pending_approval", decision_reason: "x" }, draft: "رد مقترح" }));
  return out;
};

describe("a sync with nothing new", () => {
  it("costs one call for the posts and one for each post, asks no model, and changes nothing", async () => {
    await waiting(60);
    world.posts = ["POST1", "POST2", "POST3"];
    await tick(soon()); // the first of this half hour: also looks at the waiting threads
    const before = [world.metaCalls, world.dbCalls, world.batches.length];
    const rows = await world.rows("conversations");
    expect(await tick(soon())).toMatchObject({ ran: 1, succeeded: 1 });
    expect(world.metaCalls - before[0]).toBe(4);
    expect(world.dbCalls - before[1]).toBeLessThan(30);
    expect(world.batches.length).toBe(before[2]);
    expect(world.modelCalls).toBe(0);
    expect(await world.rows("conversations")).toEqual(rows);
  });

  it("reads three posts at a time, not all at once", async () => {
    world.posts = Array.from({ length: 8 }, (_, i) => `POST${i}`);
    let now = 0;
    let most = 0;
    world.onMeta = async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 15)); now--; };
    await tick(soon());
    expect(world.metaCalls).toBe(9);
    expect(most).toBe(3);
  });

  it("with no connected page ends without asking the platform", async () => {
    await world.patch("channels", ch.id, { status: "disconnected" });
    expect(await tick(soon())).toMatchObject({ ran: 0 });
    expect(await refreshFromPlatform(ws)).toEqual({ state: "fresh" });
    expect(world.metaCalls).toBe(0);
  });
});

describe("what arrives", () => {
  const event = (body: object) => {
    const raw = JSON.stringify(body);
    return metaWebhook(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}` } }));
  };
  const commentEvent = (id: string, text: string) => event({ object: "instagram", entry: [{ id: "ACC", time: Date.now(), changes: [{ field: "comments", value: { id, media: { id: "POST1" }, from: { id: "U1", username: "ali" }, text } }] }] });
  const messageEvent = (mid: string) => event({ object: "instagram", entry: [{ id: "ACC", messaging: [{ sender: { id: "P9" }, recipient: { id: "ACC" }, timestamp: Date.now(), message: { mid, text: "السلام عليكم" } }] }] });

  it("new comments and messages are stored and worked on once, whoever brings them", async () => {
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(2) }, { id: "B", text: "سؤال", at: minutesAgo(1) }];
    expect((await commentEvent("A", "سؤال")).status).toBe(200);
    expect((await messageEvent("m1")).status).toBe(200);
    await Promise.all(pending);
    await tick(soon());
    await tick(soon());
    expect(await inbound()).toEqual(["A", "B", "m1"]);
    expect((await world.rows("drafts")).filter((d) => d.status === "pending")).toHaveLength(3);
  });

  it("a comment whose webhook failed, or never came, is brought by the next sync", async () => {
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(2) }, { id: "NEVER", text: "سؤال", at: minutesAgo(1) }];
    world.dbFault = (r) => r.method === "POST";
    expect((await commentEvent("A", "سؤال")).status).toBe(500); // so Meta delivers it again too
    await Promise.all(pending);
    world.dbFault = null;
    await tick(soon());
    expect(await inbound()).toEqual(["A", "NEVER"]);
    expect((await commentEvent("A", "سؤال")).status).toBe(200);
    await Promise.all(pending);
    expect(await inbound()).toEqual(["A", "NEVER"]);
  });

  it("a connection that dies in the middle of a sync loses nothing, and the job is tried again", async () => {
    world.posts = ["POST1", "POST2", "POST3", "POST4", "POST5"];
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(2) }];
    const cursor = (await getChannel(ch.id)).synced_at;
    let n = 0;
    world.onMeta = () => { if (++n === 4) throw new TypeError("fetch failed"); };
    await tick(soon());
    expect((await jobs())[0]).toMatchObject({ status: "queued", attempts: 1, locked_by: null, lease_until: null });
    expect((await getChannel(ch.id)).synced_at).toBe(cursor);
    world.onMeta = null;
    await forward();
    await tick(soon());
    expect(await inbound()).toEqual(["A"]);
  });
});

describe("one sync at a time", () => {
  /** How often the posts were listed: once in every sync. */
  const count = () => {
    const c = { syncs: 0, now: 0, most: 0 };
    world.onMeta = async (path) => {
      if (!/\/(media|posts)$/.test(path)) return;
      c.syncs++;
      c.most = Math.max(c.most, ++c.now);
      await new Promise((r) => setTimeout(r, 60));
      c.now--;
    };
    return c;
  };

  it("tabs that are open while the scheduler works never reach the platform", async () => {
    await tick(soon());
    const calls = world.metaCalls;
    expect(await Promise.all(Array.from({ length: 6 }, () => refreshFromPlatform(ws)))).toEqual(Array(6).fill({ state: "fresh" }));
    expect(world.metaCalls).toBe(calls);
  });

  it("many tabs with the scheduler gone make one sync, and read what is new", async () => {
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(1) }];
    const c = count();
    await Promise.all(Array.from({ length: 6 }, () => refreshFromPlatform(ws)));
    expect(c).toMatchObject({ syncs: 1, most: 1 });
    expect(await inbound()).toEqual(["A"]);
  });

  it("the scheduler and people at the same moment make one sync", async () => {
    const c = count();
    await Promise.all([tick(soon()), refreshFromPlatform(ws), tick(soon()), refreshFromPlatform(ws)]);
    expect(c.most).toBe(1);
    expect(c.syncs).toBeLessThanOrEqual(2); // one that starts after the other ended is a sync of its own
    expect((await jobs()).filter((j) => j.status === "running")).toHaveLength(0);
  });

  it("an open inbox works on its own workspace only, and on nothing heavy", async () => {
    const other = (await world.insert("workspaces", { slug: "other", name: "O", brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;
    await enqueueJobs([
      { workspaceId: other.id, type: "scheduled_report", payload: { slot: "s" } },
      { workspaceId: other.id, type: "sync_comments", payload: { channelId: ch.id } },
      { workspaceId: ws.id, type: "scheduled_report", payload: { slot: "s" } },
    ]);
    expect(await refreshFromPlatform(ws)).toEqual({ state: "read" });
    const status = async (w: WorkspaceRow, type: string) => (await jobs(type)).filter((j) => j.workspace_id === w.id).map((j) => j.status);
    expect(await status(ws, "sync_comments")).toEqual(["succeeded"]);
    expect([await status(other, "sync_comments"), await status(other, "scheduled_report")]).toEqual([["queued"], ["queued"]]);
    expect(await status(ws, "scheduled_report")).toContain("queued");
    expect(world.modelCalls).toBe(0);
  });

  it("an inbox takes back its own sync from a worker that is gone, and leaves one that isn't", async () => {
    await enqueueDue({ sync: true });
    const [dead] = await claimSyncOf(ws.id, "00000000-0000-4000-8000-0000000000aa", 360);
    expect(await claimSyncOf(ws.id, "00000000-0000-4000-8000-0000000000bb", 360)).toEqual([]);
    await world.patch("jobs", dead.id, { lease_until: minutesAgo(1) });
    const [again] = await claimSyncOf(ws.id, "00000000-0000-4000-8000-0000000000bb", 360);
    expect(again).toMatchObject({ id: dead.id, attempts: 2 });
    expect(again.history).toMatchObject([{ outcome: "interrupted" }]);
  });

  it("a moment's trouble with the queue doesn't start a sync outside it", async () => {
    world.dbFault = (r) => /rpc\/(enqueue|claim)_jobs/.test(r.path);
    await expect(tick(soon())).rejects.toThrow();
    expect(world.metaCalls).toBe(0);
  });

  it("whoever is cut off holds the place only until the lease ends", async () => {
    world.comments = [{ id: "A", text: "سؤال", at: minutesAgo(1) }];
    await enqueueDue({ sync: true });
    const taken = await claimJobs("00000000-0000-4000-8000-0000000000aa", 5, 360);
    expect(taken).toHaveLength(1); // this worker is never heard of again
    await later();
    await refreshFromPlatform(ws);
    await tick(soon());
    expect(await inbound()).toEqual([]); // still its turn, as far as anybody knows
    await world.patch("jobs", taken[0].id, { lease_until: minutesAgo(1) });
    await tick(soon());
    expect(await inbound()).toEqual(["A"]);
    expect((await world.rows("jobs")).filter((j) => j.status === "running")).toHaveLength(0);
  });
});

describe("looking for answers written outside Skedix", () => {
  const T = (n: number) => Array.from({ length: n }, (_, i) => `T${i}`);
  const read = (n: number) => platformOf(ch).ownReplies(ch, T(n));

  it("takes one request for fifty threads, and one that can't be read costs only its own answer", async () => {
    await waiting(50);
    world.unreadable = { T7: { code: 100, message: "Unsupported get request" }, T9: { code: 100, message: "Object with ID 'T9' does not exist" } };
    outside("T3");
    expect(await closeAnsweredElsewhere(ws, ch)).toBe(2); // T3 answered, T9 deleted
    expect(world.metaCalls).toBe(1);
    const status = Object.fromEntries((await world.rows("conversations")).map((c) => [c.thread_key, c.status]));
    expect([status.T3, status.T7, status.T9, status.T1]).toEqual(["replied", "pending_approval", "ignored", "pending_approval"]);
  });

  it("asks again in halves when the whole request fails, and never past its budget", async () => {
    world.batchFault = (n) => (n > 25 ? { code: 1, message: "Please reduce the amount of data" } : null);
    expect((await read(50)).unread).toEqual([]);
    expect(world.batches).toEqual([50, 25, 25]);

    for (const fault of ["drop", { code: 100, message: "Invalid parameter" }] as const) {
      world.metaCalls = 0;
      world.batchFault = () => fault;
      const r = await read(100);
      expect(world.metaCalls).toBe(REPLY_READS);
      expect(r.unread).toHaveLength(100);
      expect(r.failure).toBeTruthy();
    }
  });

  it("stops at once when Meta says too many calls, or refuses the token", async () => {
    for (const code of [4, 190]) {
      world.metaCalls = 0;
      world.batchFault = () => ({ code, message: "no" });
      expect((await read(100)).unread).toHaveLength(100);
      expect(world.metaCalls).toBe(1);
    }
  });

  it("reads a long thread to its last page before saying that nobody answered", async () => {
    world.crowd = { T1: 120 };
    outside("T1"); // on the third page
    const found = await read(3);
    expect([found.replies.get("T1")?.map((r) => r.id), found.unread]).toEqual([["OUT_T1"], []]);
    expect(world.metaCalls).toBe(3); // all three threads, then two more pages of one

    world.crowd = { T1: 50 * (REPLY_READS + 3) }; // longer than one look may cost
    world.metaCalls = 0;
    const cut = await read(3);
    expect(world.metaCalls).toBe(REPLY_READS);
    expect([cut.replies.size, cut.unread]).toEqual([0, ["T1"]]);
  });

  it("doesn't take half an answer for an unanswered comment", async () => {
    const half: [string, unknown][] = [
      ["nothing at all", {}],
      ["an answer about another thread", { id: "T9", replies: { data: [] } }],
      ["a list that isn't one", { id: "T0", replies: {} }],
      ["more pages, and no way to them", { id: "T0", replies: { data: [], paging: { next: "x" } } }],
      ["an error where the answer should be", { error: { message: "partial", code: 1 } }],
    ];
    for (const [name, answer] of half) {
      world.halfAnswers = { T0: answer };
      for (const n of [1, 3]) expect((await read(n)).unread, `${name}, ${n} threads`).toEqual(["T0"]);
    }
    world.halfAnswers = { T0: { id: "T0" } }; // how Meta says "no replies"
    expect((await read(1)).unread).toEqual([]);

    const fb = { ...ch, platform: "facebook" } as ChannelRow;
    world.halfAnswers = { T0: { id: "T0", comment_count: 2 }, T1: { id: "T1", comment_count: 0 } }; // counts two, shows none
    expect((await platformOf(fb).ownReplies(fb, ["T0", "T1"])).unread).toEqual(["T0"]);
  });

  it("asks once more for what Meta left out, not for ever", async () => {
    world.skipped = new Set(["T1", "T2"]);
    expect((await read(10)).unread).toEqual(["T1", "T2"]);
    expect(world.batches).toEqual([10, 2]);
  });

  it("happens once in a half hour for threads that wait for a person, and every time for those Skedix would answer itself", async () => {
    const [t] = await waiting(2);
    const at = (iso: string) => ({ sync: true, now: new Date(iso) });
    const run = async (o: { sync: boolean; now: Date }) => { await enqueueDue(o); await runJobs(soon()); };
    await run(at("2026-12-28T10:00:05Z"));
    outside("T0", "رديت من الموبايل", new Date().toISOString());
    await run(at("2026-12-28T10:05:05Z"));
    await run(at("2026-12-28T10:29:59Z"));
    expect((await conv(t.conv.id)).status).toBe("pending_approval");
    await run(at("2026-12-28T10:30:05Z"));
    expect((await conv(t.conv.id)).status).toBe("replied");
    expect(await jobs("check_answered")).toHaveLength(2);

    const fresh = await world.conversation(ws, ch, { key: "NEW", at: minutesAgo(3), conv: { decision_reason: "waiting for the page's automation" } });
    outside("NEW");
    await run(at("2026-12-28T10:35:05Z"));
    expect((await conv(fresh.conv.id)).status).toBe("replied");
  });

  it("leaves a page alone that Meta asked to rest", async () => {
    await waiting(2);
    world.metaFault = { code: 4, message: "limit" };
    await tick(soon());
    const calls = world.metaCalls;
    await tick(soon());
    await later();
    await refreshFromPlatform(ws);
    expect(world.metaCalls).toBe(calls);
  });
});

describe("nobody is answered twice", () => {
  it("a person who approves a draft within the half hour is stopped, sees the answer, and can still add to it", async () => {
    const owner = await person(ws);
    const [t] = await waiting(1);
    outside("T0");
    const r = await act(owner, t.conv.id, { action: "reply", text: "رد مقترح", draftId: t.draft!.id });
    expect([r.status, r.body.code]).toEqual([409, "draft_changed"]);
    expect(world.sent).toHaveLength(1); // only the one from outside
    expect((await conv(t.conv.id)).status).toBe("replied");
    expect((await world.rows("messages")).map((m) => m.external_id)).toContain("OUT_T0");
    expect((await act(owner, t.conv.id, { action: "reply", text: "وإضافة صغيرة" })).status).toBe(200);
    expect(world.sent).toHaveLength(2);
  });

  it("an automatic reply from the queue is not sent either", async () => {
    const brand = { quickReplies: [{ id: "q", enabled: true, triggers: ["لينك"], noWords: false, replies: ["اهو"] }] };
    await world.patch("workspaces", ws.id, { auto_reply_enabled: true, brand });
    const { processBacklog } = await import("../src/lib/agent");
    const { conv: c } = await world.conversation(ws, ch, { key: "Q", text: "لينك", at: minutesAgo(30), conv: { decision_reason: "queued: old comment" } });
    const { REASON } = await import("../src/modules/conversations/rules");
    await world.patch("conversations", c.id, { decision_reason: REASON.backlog });
    outside("Q");
    await processBacklog({ ...ws, auto_reply_enabled: true, brand } as WorkspaceRow, await getChannel(ch.id), soon());
    expect(world.sent).toHaveLength(1);
    expect((await conv(c.id)).status).toBe("replied");
  });

  it("when Meta can't say: an automatic reply waits for a person, and a person is held only if asking again may help", async () => {
    const owner = await person(ws);
    const [a, b] = await waiting(2);
    const { sendOnce } = await import("../src/lib/outbound");
    world.unreadable = { T0: { code: 100, message: "Unsupported get request" }, T1: { code: 2, message: "Service unavailable" } };
    await expect(
      sendOnce({ ws, channel: await getChannel(ch.id), conv: (await conv(a.conv.id)) as never, target: a.msg as never, kind: "auto_reply", key: "k", text: "رد" }),
    ).rejects.toThrow(/could not check/);
    expect((await act(owner, b.conv.id, { action: "reply", text: "رد مقترح", draftId: b.draft!.id })).status).toBe(502);
    expect(world.sent).toHaveLength(0);
    expect((await world.rows("drafts")).filter((d) => d.status === "pending")).toHaveLength(2);
    expect((await act(owner, a.conv.id, { action: "reply", text: "رد مقترح", draftId: a.draft!.id })).status).toBe(200);
    expect(world.sent).toHaveLength(1);
  });

  it("a comment that a webhook has just brought is looked at too: how new it is says nothing about its replies", async () => {
    const brand = { quickReplies: [{ id: "q", enabled: true, triggers: ["لينك"], noWords: false, replies: ["اهو"] }] };
    await world.patch("workspaces", ws.id, { auto_reply_enabled: true, brand });
    // The owner answers from the phone while the webhook is on its way.
    outside("FRESH", "رديت حالًا", new Date(Date.now() + 1000).toISOString());
    const { handleEvent } = await import("../src/modules/events/engine");
    const arrive = (id: string) => handleEvent({ type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text: "لينك", createdAt: new Date().toISOString() }, "webhook");
    await arrive("FRESH");
    expect(world.sent.map((s) => s.id)).toEqual(["OUT_FRESH"]);
    expect((await world.rows("conversations")).find((c) => c.thread_key === "FRESH")!.status).toBe("replied");
    await arrive("OTHER"); // and one nobody answered is still answered at once
    expect(world.sent.map((s) => s.target)).toEqual(["FRESH", "OTHER"]);
  });

  it("with half an answer from Meta nothing is sent, by the assistant or by a person", async () => {
    const owner = await person(ws);
    const [t] = await waiting(1);
    world.halfAnswers = { T0: { id: "T0", replies: { data: [], paging: { next: "x" } } } };
    const { sendOnce } = await import("../src/lib/outbound");
    await expect(sendOnce({ ws, channel: await getChannel(ch.id), conv: (await conv(t.conv.id)) as never, target: t.msg as never, kind: "auto_reply", key: "k", text: "رد" })).rejects.toThrow(/could not check/);
    const r = await act(owner, t.conv.id, { action: "reply", text: "رد مقترح", draftId: t.draft!.id });
    expect([r.status, r.body.code, world.sent.length]).toEqual([502, "reply_check_failed", 0]);
  });

  it("a thread too long to read is not taken for an unanswered one", async () => {
    const owner = await person(ws);
    const [t] = await waiting(1);
    world.crowd = { T0: 1000 };
    const r = await act(owner, t.conv.id, { action: "reply", text: "رد مقترح", draftId: t.draft!.id });
    expect([r.status, r.body.code, world.sent.length]).toEqual([502, "reply_check_failed", 0]);
  });

  it("our own earlier reply in the thread is not somebody else's", async () => {
    const owner = await person(ws);
    const [t] = await waiting(1);
    expect((await act(owner, t.conv.id, { action: "reply", text: "رد مقترح", draftId: t.draft!.id })).status).toBe(200);
    expect((await act(owner, t.conv.id, { action: "reply", text: "كمان حاجة" })).status).toBe(200);
    expect(world.sent).toHaveLength(2);
  });
});

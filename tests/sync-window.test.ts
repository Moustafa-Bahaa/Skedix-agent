import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world, type MetaComment } from "./helpers/world";

const model = vi.hoisted(() => ({ asked: 0 }));
vi.mock("../src/lib/llm", () => {
  const ask = async () => { model.asked++; throw new Error("a model was asked in observe mode"); };
  return { fastStructured: ask, writeStructured: ask };
});
vi.mock("../src/config", async (orig) => ({ ...(await orig<object>()), processingMode: () => "observe" }));

import type { ChannelRow, Platform, WorkspaceRow } from "../src/shared/types";

/**
 * A sync lists the newest eight posts. A post that leaves the list with comments still to be stored has to be read on:
 * see readComments in src/lib/sync.ts. Everything here runs in observe mode, on both platforms where they differ.
 */
type Sync = typeof import("../src/lib/sync")["syncChannel"];
let ws: WorkspaceRow;
let ch: ChannelRow;
let syncChannel: Sync;

/** What a new server starts with: the code, the database, and nothing remembered. */
const restart = async () => {
  vi.resetModules();
  syncChannel = (await import("../src/lib/sync")).syncChannel;
};
const row = () => getChannel(ch.id);
const sync = async () => syncChannel(ws, await row(), Date.now() + 25_000);
const both = () => Promise.all([sync(), sync()]);
const start = async (platform: Platform) => {
  ({ ws, ch } = await world.setup({ platform }));
  await world.patch("channels", ch.id, { synced_at: minutesAgo(60) });
  world.posts = ["OLD", ...Array.from({ length: 7 }, (_, i) => `P${i}`)];
};
/** Comments on one post, a second apart, the first of them `from` minutes ago. */
const on = (post: string, n: number, from: number): MetaComment[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${post}_${i}`, text: "🔥", post, at: new Date(Date.now() - from * 60_000 + i * 1000).toISOString() }));
/** Newer posts, each with a comment: OLD is out of the list, and the cursor has something to move on for. */
const publish = (n = 8, name = "NEW") => {
  const ids = Array.from({ length: n }, (_, i) => `${name}${i}`);
  world.posts = [...ids, ...world.posts];
  world.comments.push(...ids.flatMap((id) => on(id, 1, 1)));
};
const stored = async () => ((await world.allRows("messages")) as { external_id: string }[]).map((m) => m.external_id);
const missing = async () => { const have = new Set(await stored()); return world.comments.filter((c) => !have.has(c.id)).map((c) => c.id); };
const owed = async () => (await row()).sync_gaps!.filter((g) => !g.listed);
/** Every comment once, in all three places. Nobody was answered, nothing was hidden or written, no model was asked. */
const intact = async () => {
  const want = world.comments.map((c) => c.id).sort();
  for (const [table, key] of [["messages", "external_id"], ["conversations", "thread_key"], ["inbound_events", "external_id"]])
    expect((await world.allRows(table)).map((x) => x[key]).sort(), table).toEqual(want);
  expect(await owed()).toEqual([]);
  for (const table of ["drafts", "agent_executions", "outbound_actions", "approval_requests", "comment_actions"]) expect(await world.rows(table), table).toEqual([]);
  expect([world.sent, world.hidden, model.asked]).toEqual([[], [], 0]);
};
/** The clock passes the time for storing (55% of the 25 seconds) once `n` comments of the burst are on record. */
const outOfTimeAt = (n: number) => {
  onTestFinished(() => void vi.restoreAllMocks());
  const [real, fetch, taken] = [Date.now, world.fetch.bind(world), new Set<string>()];
  let late = 0;
  vi.spyOn(Date, "now").mockImplementation(() => real.call(Date) + late);
  world.fetch = async (input, init) => {
    const res = await fetch(input, init);
    if (String(input instanceof Request ? input.url : input).includes("/inbound_events") && init?.method === "POST") for (const m of String(init.body).matchAll(/"external_id":"(OLD_\d+)"/g)) taken.add(m[1]);
    if (taken.size >= n) late = 14_000;
    return res;
  };
};

beforeEach(async () => {
  await newWorld();
  model.asked = 0;
  await restart();
});

describe.each(["instagram", "facebook"] as const)("a post that leaves the newest eight on %s", (platform) => {
  beforeEach(() => start(platform));

  it.each(["one at a time", "overlapping"])("with comments a sync had no time to store: %s", async (how) => {
    const round = how === "overlapping" ? both : sync;
    world.comments = on("OLD", 200, 50);
    outOfTimeAt(128);
    await round();
    expect((await missing()).length).toBeGreaterThan(15);
    publish();
    for (let i = 0; i < 4; i++) { await restart(); await round(); }
    expect(await missing()).toEqual([]);
    await intact();
  });

  it("while the server that had just read it was stopped before it could save", async () => {
    world.comments = on("OLD", 40, 50);
    await sync();
    world.comments.push(...on("OLD", 80, 10).map((c) => ({ ...c, id: `${c.id}_late` })));
    world.dbFault = (r) => r.method !== "GET" && /^(channels|inbound_events)/.test(r.path);
    await sync();
    world.dbFault = null;
    publish();
    for (let i = 0; i < 8; i++) { await restart(); await sync(); }
    expect(await missing()).toEqual([]);
    await intact();
  });

  it("while Meta answered nothing", async () => {
    await sync();
    world.comments = on("OLD", 130, 10); // three pages
    world.listFault = true;
    await sync();
    publish();
    await sync();
    world.listFault = false;
    for (let i = 0; i < 3; i++) { await restart(); await sync(); }
    expect(await missing()).toEqual([]);
    await intact();
  });

  it("with comments that came after its last sync", async () => {
    await sync();
    world.comments = on("OLD", 3, 5);
    publish(1);
    world.posts = ["NEW0", ...world.posts.slice(2), "OLD"]; // one new post is enough for the eighth
    for (let i = 0; i < 2; i++) { await restart(); await sync(); }
    expect(await missing()).toEqual([]);
    await intact();
  });
});

describe("the last read of a post that left", () => {
  const busy = { code: 4, message: "Application request limit reached" };
  const noPermission = { code: 10, message: "Application does not have permission for this action" };
  const noPost = { code: 100, message: "Unsupported get request. Object with ID 'OLD' does not exist" };
  /** OLD is listed and read, gets `n` comments, and is out of the list before the next sync. */
  const leave = async (n: number) => {
    await sync();
    world.comments = on("OLD", n, 10);
    publish();
  };

  beforeEach(() => start("instagram"));

  it.each([["Meta is busy", busy], ["the page lost a permission", noPermission]])("waits while %s, holds nothing else up, and ends once it can", async (_, fault) => {
    await leave(70);
    world.postFault.OLD = fault;
    for (let i = 0; i < 3; i++) { await restart(); await sync(); }
    expect((await missing()).length).toBe(70); // the eight new ones are in
    expect(await owed()).toMatchObject([{ post: "OLD", after: null }]);
    world.postFault = {};
    await sync();
    await intact();
  });

  it("goes on from the page where it was cut off", async () => {
    await leave(130);
    let pages = 0;
    world.onMeta = (path) => { if (path.endsWith("/OLD/comments") && ++pages === 2) throw new TypeError("fetch failed"); };
    await sync();
    expect((await missing()).length).toBe(80);
    expect(await owed()).toMatchObject([{ post: "OLD", after: "50" }]);
    world.onMeta = null;
    await restart();
    await sync();
    await intact();
  });

  it("keeps a page on which a comment could not be stored", async () => {
    await leave(60);
    world.dbFault = (r) => JSON.stringify(r.body).includes('"OLD_30"');
    await sync();
    expect(await missing()).toEqual(["OLD_30"]);
    world.dbFault = null;
    await restart();
    await sync();
    await intact();
  });

  it("asks for a deleted post for a day, then lets it go", async () => {
    await leave(0);
    world.postFault.OLD = noPost;
    await sync();
    const [gap] = await owed();
    expect(gap).toMatchObject({ post: "OLD" });
    const back = (minutes: number) => row().then((r) => world.patch("channels", ch.id, { sync_gaps: r.sync_gaps!.map((g) => (g.left ? { ...g, left: minutesAgo(minutes) } : g)) }));
    await back(23 * 60);
    await sync();
    expect(await owed()).toHaveLength(1);
    await back(25 * 60);
    await sync();
    expect(await owed()).toEqual([]);
    await intact();
  });

  it("is one read, and older posts are never looked at again", async () => {
    await leave(5);
    const asked: string[] = [];
    world.onMeta = (path) => void asked.push(path.split("/").slice(2).join("/"));
    await sync();
    expect(asked.filter((x) => x === "OLD/comments")).toHaveLength(1);
    asked.length = 0;
    const rev = (await row()).sync_rev;
    for (let i = 0; i < 3; i++) { await restart(); await sync(); }
    // As before: the list, and one read for each of the eight. And nothing is written while nothing happens.
    expect(asked.filter((x) => x.endsWith("/media"))).toHaveLength(3);
    expect([...new Set(asked.filter((x) => x.endsWith("/comments")))].sort()).toEqual(Array.from({ length: 8 }, (_, i) => `NEW${i}/comments`));
    expect((await row()).sync_rev).toBe(rev);
    expect((await row()).sync_gaps).toHaveLength(8);
    await intact();
  });

  it("is over many waves of new posts still bounded, and loses nothing", async () => {
    let clock = 55; // comments come in the order of their times, as on the platform
    const more = (n: number, tag: string) => world.comments.push(...world.posts.slice(0, 8).flatMap((id) => on(id, n, clock).map((c) => ({ ...c, id: `${c.id}${tag}` }))));
    for (let wave = 0; wave < 5; wave++) {
      more(9, `_w${wave}`); // 72: a burst
      await both();
      clock -= 5;
      more(2, `_x${wave}`); // these come after the last sync that sees the post
      clock -= 5;
      world.posts = [...Array.from({ length: 8 }, (_, i) => `W${wave}_${i}`), ...world.posts];
    }
    for (let i = 0; i < 12; i++) { await restart(); await both(); }
    expect((await row()).sync_gaps).toHaveLength(8);
    await intact();
  });

  it("stays with its own page and workspace", async () => {
    await sync();
    const other = (await world.insert("workspaces", { slug: "other", name: "Other", brand: {} })) as unknown as WorkspaceRow;
    const theirs = await world.insert("channels", { ...(await row()), id: crypto.randomUUID(), workspace_id: other.id, external_id: "ACC2", page_id: "ACC2", sync_gaps: [], sync_rev: 0 });
    world.comments = on("OLD", 20, 10);
    publish();
    await sync();
    expect((await world.allRows("messages")).every((m) => m.workspace_id === ws.id)).toBe(true);
    expect(await getChannel(theirs.id as string)).toMatchObject({ sync_gaps: [], sync_rev: 0 });
    await intact();
  });
});

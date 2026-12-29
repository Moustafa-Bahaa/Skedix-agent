import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";
import type { Platform } from "../src/shared/types";

const model = vi.hoisted(() => ({ asked: 0 }));
vi.mock("../src/lib/llm", () => {
  const ask = async () => { model.asked++; throw new Error("a model was asked in observe mode"); };
  return { fastStructured: ask, writeStructured: ask };
});
vi.mock("../src/config", async (orig) => ({ ...(await orig<object>()), processingMode: () => "observe" }));

const posts = [
  { id: "MISSING" },
  { id: "ZERO", comments_count: 0 },
  { id: "POSITIVE", comments_count: 1 },
  { id: "NULL", comments_count: null },
];
const expected = ["C_MISSING", "C_NULL", "C_POSITIVE"];
const readPosts = ["MISSING", "NULL", "POSITIVE"];

async function setup(platform: Platform = "instagram") {
  const { ws, ch } = await world.setup({ platform, auto: false });
  await world.patch("channels", ch.id, { synced_at: minutesAgo(60) });
  world.posts = posts.map((p) => p.id);
  world.comments = readPosts.map((post) => ({ id: `C_${post}`, post, text: "test comment", at: minutesAgo(10) }));
  const reads: string[] = [];
  const fetch = world.fetch.bind(world);
  world.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "graph.facebook.com" && (init?.method ?? (input instanceof Request ? input.method : "GET")) === "GET") {
      if (url.pathname.endsWith(platform === "instagram" ? "/ACC/media" : "/ACC/posts")) return Response.json({ data: posts });
      const match = url.pathname.match(/\/([^/]+)\/comments$/);
      if (match) reads.push(match[1]);
    }
    return fetch(input, init);
  };
  return { ws, ch, reads };
}

beforeEach(async () => {
  await newWorld();
  vi.resetModules();
  model.asked = 0;
});

describe("unknown Instagram comment count", () => {
  it("reads missing and null counts but skips an explicit zero in recent sync", async () => {
    const { ch, reads } = await setup();
    const { fetchNewComments } = await import("../src/lib/meta/comments");
    const result = await fetchNewComments(ch, minutesAgo(60));
    expect(result.comments.map((c) => c.externalId).sort()).toEqual(expected);
    expect(result.posts).toEqual(posts.map((p) => p.id));
    expect(result.gaps).toEqual([]);
    expect(reads.sort()).toEqual(readPosts);
  });

  it("uses the same distinction for unanswered-comment import", async () => {
    const { ch, reads } = await setup();
    const { fetchUnansweredComments } = await import("../src/lib/meta/comments");
    const result = await fetchUnansweredComments(ch, { deadline: Date.now() + 30_000 });
    expect(result.comments.map((c) => c.externalId).sort()).toEqual(expected);
    expect(result.postsRead).toBe(3);
    expect(result.done).toBe(true);
    expect(reads.sort()).toEqual(readPosts);
    expect(await world.rows("messages")).toEqual([]);
  });

  it("keeps unknown posts as gaps if the sync deadline has already passed", async () => {
    const { ch, reads } = await setup();
    const { fetchNewComments } = await import("../src/lib/meta/comments");
    const since = minutesAgo(60);
    const result = await fetchNewComments(ch, since, 0);
    expect(result.comments).toEqual([]);
    expect(reads).toEqual([]);
    expect(result.gaps.sort((a, b) => a.post.localeCompare(b.post))).toEqual(readPosts.map((post) => ({ post, after: null, since })));
  });

  it("stores the newly discovered comments once across successive Observe Mode syncs", async () => {
    const { ws, ch } = await setup();
    const { syncChannel } = await import("../src/lib/sync");
    for (let i = 0; i < 3; i++) await syncChannel(ws, await getChannel(ch.id), Date.now() + 30_000);
    for (const [table, key] of [["messages", "external_id"], ["conversations", "thread_key"], ["inbound_events", "external_id"]]) {
      expect((await world.allRows(table)).map((r) => r[key]).sort(), table).toEqual(expected);
    }
    expect((await getChannel(ch.id)).sync_gaps!.filter((g) => !g.listed)).toEqual([]);
    for (const table of ["drafts", "agent_executions", "outbound_actions", "approval_requests", "comment_actions"]) expect(await world.rows(table), table).toEqual([]);
    expect([world.sent, world.hidden, model.asked]).toEqual([[], [], 0]);
  });

  it("does not apply the Instagram count shortcut to Facebook", async () => {
    const { ch, reads } = await setup("facebook");
    const { fetchNewComments, fetchUnansweredComments } = await import("../src/lib/meta/comments");
    const recent = await fetchNewComments(ch, minutesAgo(60));
    expect(recent.comments.map((c) => c.externalId).sort()).toEqual(expected);
    expect(reads.sort()).toEqual([...readPosts, "ZERO"].sort());
    reads.length = 0;
    const imported = await fetchUnansweredComments(ch, { deadline: Date.now() + 30_000 });
    expect(imported.comments.map((c) => c.externalId).sort()).toEqual(expected);
    expect(imported.postsRead).toBe(4);
    expect(reads.sort()).toEqual([...readPosts, "ZERO"].sort());
  });
});

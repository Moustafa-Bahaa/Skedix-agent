import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChannel, minutesAgo, newWorld, world } from "./helpers/world";
import { act, connect, disconnect, person, workspace, type Person } from "./helpers/people";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));

import { db } from "../src/lib/db";
import { recoverHides } from "../src/lib/moderation";
import type { ChannelRow, WorkspaceRow } from "../src/shared/types";

/** Hiding a comment: the record comes before Meta, and says only what is known. Through the route people use. */

const records = () => world.rows("comment_actions");
const lines = async () => (await world.rows("action_log")).filter((l) => l.kind === "hide_comment");
const conv = async () => (await world.rows("conversations"))[0];
const HIDDEN = { status: "ignored", decision_reason: "hidden as spam by owner" };

let ws: WorkspaceRow;
let ch: ChannelRow;
let owner: Person;
let member: Person;
let id: string;
const hide = (p: Person = member) => act(p, id, { action: "hide" });
const age = async (minutes: number, patch: object = {}) => world.patch("comment_actions", String((await records()).at(-1)!.id), { started_at: minutesAgo(minutes), ...patch });
const recover = async () => recoverHides(ws, await getChannel(ch.id));

beforeEach(async () => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
  ({ ws, ch } = await world.setup({ platform: "facebook", auto: false }));
  [owner, member] = [await person(ws, "owner"), await person(ws, "member")];
  id = (await world.conversation(ws, ch, { key: "C1", at: minutesAgo(30), conv: { status: "needs_owner", category: "spam" } })).conv.id;
});

describe("the record", () => {
  it("is there, pending, before Meta is asked; and ends as succeeded with who, where, what and when", async () => {
    let seen: unknown;
    const fetched = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("graph.facebook.com") && String(init?.body).includes("is_hidden")) seen = (await records()).map((r) => r.status);
      return fetched(input, init);
    });
    expect((await hide()).status).toBe(200);
    vi.stubGlobal("fetch", fetched);
    expect(seen).toEqual(["pending"]);
    const [r] = await records();
    expect(r).toMatchObject({ status: "succeeded", workspace_id: ws.id, channel_id: ch.id, conversation_id: id, platform: "facebook", page_external_id: "ACC", comment_id: world.hidden[0].target, actor_user_id: member.id, attempt: 1, error: null });
    expect(Date.parse(String(r.finished_at))).toBeGreaterThanOrEqual(Date.parse(String(r.started_at)));
    expect(r.finalized_at).toBeTruthy();
    expect(await conv()).toMatchObject(HIDDEN);
    expect(await lines()).toMatchObject([{ id: r.id, detail: { actor: member.id, page: "ACC", comment: r.comment_id } }]);
  });

  it("can't be written: Meta is not asked, and nothing changes", async () => {
    world.dbFault = (r) => r.path === "comment_actions" && r.method === "POST";
    const r = await hide();
    world.dbFault = null;
    expect(r).toMatchObject({ status: 503, body: { code: "hide_not_recorded" } });
    expect([world.hidden.length, world.metaCalls, (await records()).length, (await lines()).length]).toEqual([0, 0, 0, 0]);
    expect(await conv()).toMatchObject({ status: "needs_owner" });
  });

  it("can't even be read: the same", async () => {
    world.dbFault = (r) => r.path === "comment_actions";
    expect(await hide()).toMatchObject({ status: 503, body: { code: "hide_not_recorded" } });
    world.dbFault = null;
    expect(world.metaCalls).toBe(0);
  });

  /** Looks like one of Meta's tokens. Put together here, so that no scan takes it for a real one. */
  const made = (x: string) => ["EA", "AB", x, "secret".repeat(3)].join("");
  it("carries no token, whatever Meta's error says", async () => {
    world.metaFault = { code: 100, message: `Bad call: access_token=${made("one")} for ${made("two")}, sara@example.com` };
    expect((await hide()).status).toBe(502);
    const all = JSON.stringify([await records(), await world.rows("action_log")]);
    expect(all).toContain("Bad call");
    expect(all).not.toMatch(/EAAB|sara@|TOKEN_OF|secret/);
  });
});

describe("how it ends", () => {
  it("refused by Meta: failed, the conversation stays; a new try is a new record", async () => {
    world.send = "reject";
    expect((await hide()).status).toBe(502);
    expect(await conv()).toMatchObject({ status: "needs_owner" });
    world.send = "ok";
    expect((await hide(owner)).status).toBe(200);
    expect((await records()).map((r) => [r.attempt, r.status, r.actor_user_id])).toEqual([[1, "failed", member.id], [2, "succeeded", owner.id]]);
    expect(await lines()).toHaveLength(1);
  });

  it.each(["drop", "accept_then_drop", "accept_then_500"] as const)("no usable answer (%s): unknown, never called a success", async (mode) => {
    world.send = mode;
    expect(await hide()).toMatchObject({ status: 502, body: { code: "hide_unknown" } });
    expect((await records()).map((r) => r.status)).toEqual(["unknown"]);
    expect(await conv()).toMatchObject({ status: "needs_owner" });
    expect(await lines()).toEqual([]);
  });

  it("an answer that doesn't say yes is not a yes", async () => {
    world.hideAnswer = { success: false };
    expect(await hide()).toMatchObject({ status: 502, body: { code: "hide_unknown" } });
    expect((await records()).map((r) => r.status)).toEqual(["unknown"]);
  });

  it("hidden, but our record can't be updated: said as it is, and completed later without asking Meta to hide again", async () => {
    world.dbFault = (r) => r.path === "comment_actions" && r.method === "PATCH";
    expect(await hide()).toMatchObject({ status: 500, body: { code: "hide_unsaved" } });
    world.dbFault = null;
    expect([world.hidden.length, (await records())[0].status, (await conv()).status]).toEqual([1, "pending", "needs_owner"]);
    expect(await recover()).toBe(0); // its own request may still be at it
    await age(7);
    expect(await recover()).toBe(2);
    expect((await records()).map((r) => [r.status, Boolean(r.finalized_at)])).toEqual([["succeeded", true]]);
    expect([world.hidden.length, (await lines()).length]).toEqual([1, 1]);
    expect(await conv()).toMatchObject(HIDDEN);
  });

  it("recorded, but the inbox couldn't follow: a success, and the next sync closes the conversation", async () => {
    world.dbFault = (r) => r.path === "conversations" && r.method === "PATCH";
    expect((await hide()).status).toBe(200);
    world.dbFault = null;
    expect((await records())[0]).toMatchObject({ status: "succeeded", finalized_at: null });
    await age(2);
    await recover();
    expect(await conv()).toMatchObject(HIDDEN);
    expect([world.hidden.length, (await lines()).length]).toEqual([1, 1]);
  });
});

describe("an unknown one is settled by what Meta shows", () => {
  it("hidden: the sync records the success, once", async () => {
    world.send = "accept_then_drop";
    await hide();
    await recover();
    await recover();
    expect((await records()).map((r) => r.status)).toEqual(["succeeded"]);
    expect([world.hidden.length, (await lines()).length]).toEqual([1, 1]);
  });
  it("pressing again asks first, and hides again only if it isn't hidden", async () => {
    world.send = "accept_then_drop";
    await hide();
    world.send = "ok";
    expect((await hide()).status).toBe(200);
    expect([world.hidden.length, (await records()).length]).toEqual([1, 1]);
  });
  it("not hidden: failed, but not before Meta had time; and a new try works", async () => {
    world.send = "drop";
    await hide();
    await recover();
    expect((await records())[0].status).toBe("unknown");
    await age(5, { finished_at: minutesAgo(4) });
    await recover();
    expect((await records())[0].status).toBe("failed");
    world.send = "ok";
    expect((await hide()).status).toBe(200);
    expect((await records()).map((r) => r.status)).toEqual(["failed", "succeeded"]);
  });
  it("Meta can't say: it stays unknown", async () => {
    world.send = "accept_then_drop";
    await hide();
    world.hiddenReadable = false;
    await age(30, { finished_at: minutesAgo(29) });
    await recover();
    expect((await records()).map((r) => r.status)).toEqual(["unknown"]);
    expect(await lines()).toEqual([]);
  });
});

describe("asked more than once", () => {
  it("one after the other: one record, one call, one line", async () => {
    for (let i = 0; i < 3; i++) expect((await hide(i % 2 ? owner : member)).status).toBe(200);
    expect([world.hidden.length, (await records()).length, (await lines()).length]).toEqual([1, 1, 1]);
  });
  it("many at once: Meta is asked once", async () => {
    world.sendDelay = 60;
    const r = await Promise.all(Array.from({ length: 8 }, (_, i) => hide(i % 2 ? owner : member)));
    expect(r.every((x) => x.status === 200 || (x.status === 409 && x.body.code === "hide_in_progress"))).toBe(true);
    expect(r.some((x) => x.status === 200)).toBe(true);
    expect([world.hidden.length, (await records()).length, (await lines()).length]).toEqual([1, 1, 1]);
  });
  it("opened again and hidden again: that is a new action", async () => {
    await hide();
    await act(owner, id, { action: "reopen" });
    expect((await hide(owner)).status).toBe(200);
    expect((await records()).map((r) => [r.attempt, r.actor_user_id])).toEqual([[1, member.id], [2, owner.id]]);
  });
});

describe("who may", () => {
  it("any member of the workspace, as before, without an approval", async () => {
    await world.patch("workspaces", ws.id, { policy: { approvers: { low: "admin", medium: "admin", high: "admin" } } });
    expect((await hide(member)).status).toBe(200);
    expect(await world.rows("approval_requests")).toEqual([]);
  });
  it("nobody else: refused before anything is recorded or asked", async () => {
    const stranger = await person(await workspace("other"));
    expect((await hide(stranger)).status).toBe(404);
    expect((await hide({ id: stranger.id, ws })).status).toBe(404); // names the other workspace in the cookie
    expect((await hide({ id: "00000000-0000-4000-8000-00000000dead", ws })).status).toBe(403); // no longer in any
    expect((await hide({ id: "", ws })).status).toBe(401);
    expect([world.metaCalls, (await records()).length]).toEqual([0, 0]);
  });
  it("a private message can't be hidden, and leaves no record", async () => {
    id = (await world.conversation(ws, ch, { kind: "message", key: "CUST" })).conv.id;
    expect(await hide()).toMatchObject({ status: 400, body: { code: "comments_only" } });
    expect(await records()).toEqual([]);
  });
});

describe("while the page moves", () => {
  it("a hide that is on its way holds the move; an old one is left as unknown", async () => {
    const B = await person(await workspace("other"));
    world.dbFault = (r) => r.path === "comment_actions" && r.method === "PATCH";
    await hide();
    world.dbFault = null;
    await disconnect(owner, ch.id);
    expect(await connect(B, "TOKEN_OF_B")).toMatchObject({ connected: 0, error: expect.stringContaining("استنى دقيقة") });
    await age(7);
    expect((await connect(B, "TOKEN_OF_B")).connected).toBe(1);
    expect((await records()).map((r) => r.status)).toEqual(["unknown"]);
    expect((await hide()).status).toBe(409);
    expect(world.hidden).toHaveLength(1);
  });
  it("the database itself refuses a record on a page that is not connected", async () => {
    await disconnect(owner, ch.id);
    const { error } = await db().from("comment_actions").insert({ workspace_id: ws.id, channel_id: ch.id, conversation_id: id, platform: "facebook", page_external_id: "ACC", comment_id: "X" });
    expect(error?.code).toBe("SK003");
  });
});

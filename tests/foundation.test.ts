import { beforeEach, describe, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

/** Who is signed in, for the routes below. */
let me: { user: { id: string; email: null }; ws: WorkspaceRow; role: "owner"; workspaces: [] };
vi.mock("../src/lib/auth", async (orig) => ({ ...(await orig<object>()), requireApi: async () => me }));

import { NextRequest } from "next/server";
import { POST as conversationRoute } from "../src/app/api/conversations/[id]/route";
import { POST as bulkRoute } from "../src/app/api/conversations/bulk/route";
import { DELETE as channelRoute } from "../src/app/api/channels/[id]/route";
import { POST as importRoute } from "../src/app/api/import/route";
import { GraphError, GraphNetworkError } from "../src/lib/meta/graph";
import { summarize } from "../src/modules/analytics/overview";
import { platformOf } from "../src/modules/integrations";
import { AppError, certainlyNotSent, DatabaseError, isGone, PlatformError, publicError } from "../src/shared/errors";
import type { ChannelRow, WorkspaceRow } from "../src/shared/types";

const USER = "11111111-1111-4111-8111-111111111111";
const NOBODY = "99999999-9999-4999-8999-999999999999";
const post = (body: object) => new NextRequest("http://x.test/api", { method: "POST", body: JSON.stringify(body) });
const act = (id: string, body: object) => conversationRoute(post(body), { params: Promise.resolve({ id }) });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

/** Our workspace is signed in; the conversation belongs to someone else's. */
async function twoWorkspaces() {
  const { ws, ch } = await world.setup();
  const theirs = await world.conversation(ws, ch, { draft: "مسودة", conv: { status: "pending_approval" } });
  const mine = (await world.insert("workspaces", { slug: "mine", name: "Mine", brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;
  me = { user: { id: USER, email: null }, ws: mine, role: "owner", workspaces: [] };
  return { theirWs: ws, ch, ...theirs };
}

describe("another workspace's things", () => {
  const actions = [
    { action: "reply", text: "أهلا" }, { action: "done" }, { action: "hide" }, { action: "redraft" },
    { action: "spam" }, { action: "reopen" }, { action: "settle", how: "was_sent" },
  ];
  for (const a of actions) {
    it(`"${a.action}" on a conversation answers 404 and changes nothing`, async () => {
      const { conv } = await twoWorkspaces();
      const before = [await world.rows("conversations"), await world.rows("drafts"), await world.rows("action_log")];
      const res = await act(conv.id, a);
      expect(res.status).toBe(404);
      expect((await act(NOBODY, a)).status).toBe(404);
      expect(await res.json()).toEqual(await (await act(NOBODY, a)).json()); // the answer doesn't give away that it exists
      expect([await world.rows("conversations"), await world.rows("drafts"), await world.rows("action_log")]).toEqual(before);
      expect(world.sent).toHaveLength(0);
      expect(world.modelCalls).toBe(0);
    });
  }

  it("the bulk route refuses them one by one", async () => {
    const { conv } = await twoWorkspaces();
    const out = await (await bulkRoute(post({ action: "reply", ids: [conv.id], text: "أهلا {name}" }))).json();
    expect(out.done).toEqual([]);
    expect(out.failed).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain("ali");
    expect(world.sent).toHaveLength(0);
  });

  it("a draft of theirs can't be sent through a conversation of mine", async () => {
    const { draft, ch } = await twoWorkspaces();
    const { id: _, created_at: __, ...page } = ch;
    const mine = (await world.insert("channels", { ...page, workspace_id: me.ws.id, external_id: "MINE", page_id: "MINE" })) as unknown as ChannelRow;
    const own = await world.conversation(me.ws, mine, { key: "C2" });
    expect((await act(own.conv.id, { action: "reply", text: "أهلا", draftId: draft!.id })).status).toBe(409);
    expect(world.sent).toHaveLength(0);
  });

  it("their channel can't be disconnected", async () => {
    const { ch } = await twoWorkspaces();
    const res = await channelRoute(new Request("http://x.test"), { params: Promise.resolve({ id: ch.id }) });
    expect(res.status).toBe(404);
    expect((await world.rows("channels"))[0]).toMatchObject({ status: "active" });
  });

  it("old comments of another brand can't be imported", async () => {
    await twoWorkspaces();
    const res = await importRoute(post({ brandId: "shop" }));
    expect(res.status).toBe(403);
  });
});

describe("my own conversation still works through the routes", () => {
  it("replies, and the reply is recorded once", async () => {
    const { theirWs, conv } = await twoWorkspaces();
    me = { ...me, ws: theirWs };
    const res = await act(conv.id, { action: "reply", text: "أهلا" });
    expect(res.status).toBe(200);
    expect(world.sent.map((s) => s.text)).toEqual(["أهلا"]);
    expect((await world.rows("conversations"))[0]).toMatchObject({ status: "replied" });
  });

  it("the bulk route puts the person's name in", async () => {
    const { theirWs, conv } = await twoWorkspaces();
    me = { ...me, ws: theirWs };
    const out = await (await bulkRoute(post({ action: "reply", ids: [conv.id], text: "أهلا {name} !" }))).json();
    expect(out.done).toEqual([conv.id]);
    expect(world.sent.map((s) => s.text)).toEqual(["أهلا ali!"]);
  });

  it("Meta's refusal reaches the owner as a refusal, and its words stay in the record", async () => {
    const { theirWs, conv } = await twoWorkspaces();
    me = { ...me, ws: theirWs };
    world.send = "reject";
    const res = await act(conv.id, { action: "reply", text: "أهلا" });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "platform_failed", error: expect.not.stringContaining("Invalid parameter") });
    expect((await world.rows("outbound_actions"))[0].error).toContain("Invalid parameter");
  });
});

describe("errors", () => {
  it("a fault of ours is logged, and its details stay on the server", async () => {
    const { theirWs, conv } = await twoWorkspaces();
    me = { ...me, ws: theirWs };
    world.dbFault = () => true;
    const res = await act(conv.id, { action: "done" });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/database|\[db\]/);
    expect(JSON.parse(logged.mock.calls[0][0])).toMatchObject({ level: "error", area: "api", source: "conversation", error: { name: "DatabaseError", code: "XX000" } });
  });

  it("publicError shows app errors as they are", () => {
    expect(publicError(new AppError(409, "اتبعت قبل كده"), "x")).toEqual({ status: 409, message: "اتبعت قبل كده", code: "conflict", params: undefined });
    expect(publicError(new Error("secret host db.internal"), "x").message).not.toContain("secret");
    expect(publicError("text", "x").status).toBe(500);
  });

  it("a platform's failure says what we may do next", () => {
    expect(isGone(new GraphError("Object with ID 'x' does not exist, cannot be loaded due to missing permissions", 400, 100))).toBe(true);
    expect(isGone(new Error("column does not exist"))).toBe(false); // ours, not a deleted comment
    expect(new GraphError("Invalid cursor", 400, 100).refused).toBe(true);
    expect(certainlyNotSent(new GraphNetworkError("dropped"))).toBe(false);
    expect(certainlyNotSent(new GraphNetworkError("no dns", true))).toBe(true);
    expect(certainlyNotSent(new Error("our own check"))).toBe(true);
    expect(new GraphError("x", 401, 190)).toBeInstanceOf(PlatformError);
    expect(new GraphError("x", 401, 190).status).toBe(502); // Meta's 401 is not the person's session
  });
});

describe("providers", () => {
  it("every platform has an adapter", () => {
    for (const platform of ["facebook", "instagram"] as const) expect(platformOf({ platform }).replyToComment).toBeTypeOf("function");
  });

  for (const name of ["gemini", "claude"] as const) {
    it(`AI_PROVIDER=${name} uses only ${name}`, async () => {
      vi.resetModules();
      vi.doUnmock("../src/lib/llm");
      const calls: string[] = [];
      const answer = { data: {}, model: "m", usage: { input_tokens: 0, output_tokens: 0 } };
      const fake = (n: string) => ({ write: async () => (calls.push(`${n}.write`), answer), fast: async () => (calls.push(`${n}.fast`), answer) });
      vi.doMock("../src/lib/llm/claude", () => ({ claudeProvider: fake("claude") }));
      vi.doMock("../src/lib/llm/gemini", () => ({ geminiProvider: fake("gemini") }));
      vi.stubEnv("AI_PROVIDER", name);
      vi.stubEnv("ANTHROPIC_API_KEY", "x");
      const llm = await import("../src/lib/llm");
      await llm.writeStructured({} as never);
      await llm.fastStructured({} as never);
      expect(calls).toEqual([`${name}.write`, `${name}.fast`]);
      vi.unstubAllEnvs();
    });
  }
});

describe("the week in numbers", () => {
  it("counts who handled what, without a database", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    const row = (status: string, decision_reason: string | null = null) =>
      ({ status, kind: "comment", category: "praise", decision_reason, last_inbound_at: now.toISOString(), created_at: now.toISOString() }) as Parameters<typeof summarize>[0][number];
    expect(summarize([], now, 30)).toMatchObject({ week: 0, capped: false, days: { length: 30 } });
    expect(summarize(Array(1000).fill(row("new")), now).capped).toBe(true);
    const o = summarize([row("auto_replied"), row("done", "auto: no words to answer"), row("done", "handled by owner"), row("replied"), row("needs_owner"), row("new")], now);
    expect(o).toMatchObject({ week: 6, today: 6, handledForYou: 2, youAnswered: 2, waiting: 1, byCategory: [{ key: "praise", count: 6 }] });
  });
});

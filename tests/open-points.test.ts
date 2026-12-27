import { beforeEach, expect, it, vi } from "vitest";
import { minutesAgo, newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { recoverInterrupted } from "../src/lib/agent";
import { handleEvent } from "../src/modules/events/engine";
import { claimAction, countBuckets } from "../src/lib/db";
import { inboxOverview } from "../src/modules/analytics/overview";
import type { IncomingComment } from "../src/shared/types";

const comment = (id: string, o: Partial<IncomingComment> = {}): IncomingComment => ({
  type: "comment", platform: "instagram", accountId: "ACC", externalId: id, postId: "POST1", parentId: null, authorId: "U1", authorName: "ali", text: "جامد", createdAt: new Date().toISOString(), ...o,
});
const one = async (t: string) => (await world.rows(t))[0];

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

it("alerts the owner on Telegram once when an automatic reply has an unknown outcome", async () => {
  const { ws } = await world.setup();
  await world.patch("workspaces", ws.id, { telegram_chat_id: "77" });
  world.send = "drop";
  await handleEvent(comment("C1"));
  await recoverInterrupted((await one("workspaces")) as never, Date.now() + 10_000);
  expect(world.telegram).toHaveLength(1);
  expect(world.telegram[0]).toContain("ali");
});

it("the daily job looks for unknown private replies from the last days", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook" });
  const x = await world.conversation(ws, ch, { kind: "message", key: "P1", at: minutesAgo(600), conv: { status: "needs_owner" } });
  const a = await claimAction({ workspace_id: ws.id, channel_id: ch.id, conversation_id: x.conv.id, message_id: x.msg.id, draft_id: null, kind: "auto_reply", idempotency_key: "k", text: "تسلم", target_id: "P1", actor_user_id: null });
  await world.patch("outbound_actions", a!.id, { status: "unknown", started_at: minutesAgo(590), finished_at: minutesAgo(590) });
  world.sent.push({ id: "R", target: "P1", text: "تسلم", at: minutesAgo(590) });
  await recoverInterrupted(ws, Date.now() + 10_000);
  expect((await one("outbound_actions")).status).toBe("sent");
});

it("marks the conversation answered even when Meta's clock is ahead of ours", async () => {
  await world.setup();
  await handleEvent(comment("C1", { createdAt: new Date(Date.now() + 8000).toISOString() }));
  expect(world.sent).toHaveLength(1);
  expect((await one("conversations")).status).toBe("auto_replied");
});

it("the overview counts stuck messages like the tab does", async () => {
  const { ws, ch } = await world.setup({ platform: "facebook" });
  await world.conversation(ws, ch, { kind: "message", key: "P1", at: minutesAgo(20) });
  expect((await inboxOverview(ws.id)).waiting).toBe((await countBuckets(ws.id)).wait);
});

it("stores a comment with characters Postgres refuses", async () => {
  await world.setup({ auto: false });
  await handleEvent(comment("C1", { text: "جا\u0000مد \ud83d", authorName: "a\u0000li" }));
  expect(await one("messages")).toMatchObject({ text: "جامد \ufffd", author_name: "ali" });
});

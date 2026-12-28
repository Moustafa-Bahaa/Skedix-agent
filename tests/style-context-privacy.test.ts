import { beforeEach, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));

import { processConversation } from "../src/lib/agent";
import { listEditedReplies } from "../src/lib/db";
import type { ConversationRow, MessageRow } from "../src/shared/types";

const OLD_DRAFT = "synthetic unrelated draft marker";
const OLD_FINAL = "synthetic unrelated final marker @example_fixture";
const CURRENT = "synthetic current customer question";

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await newWorld();
});

for (const kind of ["comment", "message"] as const) {
  it(`${kind}: never sends another customer's raw edited replies to the model`, async () => {
    const { ws, ch } = await world.setup({ platform: "instagram", auto: false });
    const previous = await world.conversation(ws, ch, {
      kind: "comment", key: "OLD", conv: { contact_id: "OTHER", status: "done" },
    });
    await world.insert("drafts", {
      conversation_id: previous.conv.id, message_id: previous.msg.id,
      text: OLD_DRAFT, final_text: OLD_FINAL, status: "sent", decided_at: new Date().toISOString(),
    });
    // Positive control: the fixture was actually eligible for the old prompt path.
    expect(await listEditedReplies(ws.id)).toContainEqual(expect.objectContaining({ text: OLD_DRAFT, final_text: OLD_FINAL }));
    const current = await world.conversation(ws, ch, {
      kind, key: kind === "message" ? "U1" : "NEW", text: CURRENT,
    });
    world.cls = { ...world.cls, category: "question" };
    const result = await processConversation(ws, ch, current.conv as unknown as ConversationRow, current.msg as unknown as MessageRow);
    expect(result.status).toBe("pending_approval");
    expect(world.modelCalls).toBeGreaterThanOrEqual(2);
    const prompts = world.prompts.join("\n");
    expect(prompts).toContain(CURRENT);
    expect(prompts).not.toContain(OLD_DRAFT);
    expect(prompts).not.toContain(OLD_FINAL);
    expect(prompts).not.toContain("<owner_edits>");
    expect(await listEditedReplies(ws.id)).toContainEqual(expect.objectContaining({ text: OLD_DRAFT, final_text: OLD_FINAL }));
    expect(world.sent).toHaveLength(0);
  });
}

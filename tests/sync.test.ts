import { describe, expect, it } from "vitest";
import { fbToEvents } from "../src/lib/meta/adapters/facebook";
import { igToEvents } from "../src/lib/meta/adapters/instagram";
import { nextCursor } from "../src/lib/sync";

const since = new Date("2026-12-12T01:00:00Z").getTime();

describe("igToEvents", () => {
  const ch = { external_id: "IG1", username: "bb_code_" };
  it("keeps new comments and replies, drops old ones and the account's own", () => {
    const ev = igToEvents(ch, "M1", [
      { id: "c1", text: "ازاي انزله", timestamp: "2026-12-12T01:18:37+0000", username: "a7med" },
      { id: "c0", text: "old", timestamp: "2026-12-12T00:59:00+0000", username: "x" },
      { id: "c2", text: "رد", timestamp: "2026-12-12T01:05:00+0000", username: "bb_code_" },
      {
        id: "c3",
        text: "1",
        timestamp: "2026-12-12T01:02:00+0000",
        username: "y",
        from: { id: "U3", username: "y" },
        replies: { data: [{ id: "r1", text: "تمام", timestamp: "2026-12-12T01:10:00+0000", username: "z" }] },
      },
    ], since);
    expect(ev.map((e) => e.externalId)).toEqual(["c1", "c3", "r1"]);
    expect(ev[0]).toMatchObject({ platform: "instagram", accountId: "IG1", postId: "M1", parentId: null, authorName: "a7med" });
    expect(ev[2].parentId).toBe("c3");
    expect(ev[1].authorId).toBe("U3");
  });
});

describe("fbToEvents", () => {
  it("maps comments, threads replies and skips the page itself", () => {
    const ev = fbToEvents({ external_id: "P1" }, "P1_9", [
      { id: "a", message: "سؤال", created_time: "2026-12-12T01:30:00+0000", from: { id: "U1", name: "Ali" }, parent: { id: "P1_9" } },
      { id: "b", message: "رد", created_time: "2026-12-12T01:31:00+0000", from: { id: "U2", name: "Omar" }, parent: { id: "a" } },
      { id: "c", message: "من الصفحة", created_time: "2026-12-12T01:32:00+0000", from: { id: "P1" } },
      { id: "d", message: "قديم", created_time: "2026-12-11T20:00:00+0000", from: { id: "U4" } },
    ], since);
    expect(ev.map((e) => [e.externalId, e.parentId])).toEqual([["a", null], ["b", "a"]]);
  });
});

describe("nextCursor", () => {
  const now = new Date("2026-12-12T02:00:00Z").getTime();
  it("stays put when nothing was handled", () => {
    expect(nextCursor("2026-12-12T01:00:00.000Z", [], now)).toBe("2026-12-12T01:00:00.000Z");
  });
  it("moves to one second before the newest handled comment", () => {
    expect(nextCursor("2026-12-12T01:00:00.000Z", ["2026-12-12T01:10:00.000Z", "2026-12-12T01:20:00.000Z"], now)).toBe(
      "2026-12-12T01:19:59.000Z",
    );
  });
});

describe("answers written outside Skedix", () => {
  it("attaches the account's own Instagram reply to the comment it answers", () => {
    const ev = igToEvents({ external_id: "IG1", username: "bb_code_" }, "M1", [
      {
        id: "c1",
        text: "لينك",
        timestamp: "2026-12-12T01:10:00+0000",
        username: "ali",
        replies: { data: [{ id: "a1", text: "بعتلك رسالة", timestamp: "2026-12-12T01:10:05+0000", username: "bb_code_" }] },
      },
      { id: "c2", text: "1", timestamp: "2026-12-12T01:11:00+0000", username: "omar" },
    ], since);
    expect(ev[0].pageReplies).toEqual([{ id: "a1", text: "بعتلك رسالة", createdAt: "2026-12-12T01:10:05.000Z" }]);
    expect(ev[1].pageReplies).toBeUndefined();
  });

  it("finds the page's Facebook reply in the same thread", () => {
    const ev = fbToEvents({ external_id: "P1" }, "P1_9", [
      { id: "r", message: "أهلا", created_time: "2026-12-12T01:31:00+0000", from: { id: "P1" }, parent: { id: "a" } },
      { id: "a", message: "سؤال", created_time: "2026-12-12T01:30:00+0000", from: { id: "U1", name: "Ali" } },
    ], since);
    expect(ev).toHaveLength(1);
    expect(ev[0].pageReplies?.map((r) => r.id)).toEqual(["r"]);
  });
});

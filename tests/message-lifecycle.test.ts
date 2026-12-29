import { describe, expect, it } from "vitest";
import { readMessageDeletion } from "../src/lib/meta/adapters/message-deletion";
const now = Date.parse("2026-12-28T20:00:00.000Z");
const item = { sender: { id: "C" }, recipient: { id: "IG" }, timestamp: now, message: { mid: "M", is_deleted: true, text: "synthetic private content", attachments: [{ id: "secret" }] } };
const read = (value: unknown) => readMessageDeletion("instagram", "IG", value, now);

describe("reading a deletion notice", () => {
  it("returns only identity and time for inbound deletion", () => expect(read(item)).toEqual({ kind: "deletion", event: { type: "message_deleted", platform: "instagram", accountId: "IG", contactId: "C", messageId: "M", direction: "in", occurredAt: "2026-12-28T20:00:00.000Z" } }));
  it("accepts a deletion without text", () => expect(read({ ...item, message: { mid: "M", is_deleted: true } }).kind).toBe("deletion"));
  it("reads an outbound echo deletion", () => expect(read({ ...item, sender: item.recipient, recipient: item.sender, message: { mid: "M", is_deleted: true, is_echo: true } })).toMatchObject({ event: { direction: "out", contactId: "C" } }));
  it("does not treat normal messages or read receipts as deletion", () => {
    expect(read({ ...item, message: { mid: "M", is_deleted: false } }).kind).toBe("not_deletion");
    expect(read({ read: { mid: "M" } }).kind).toBe("not_deletion");
  });
  it("fails closed on nonboolean deletion flags", () => expect(read({ ...item, message: { mid: "M", is_deleted: "true" } })).toEqual({ kind: "invalid", reason: "flag" }));
  it("rejects foreign account and identical parties", () => {
    for (const v of [{ ...item, recipient: { id: "OTHER" } }, { ...item, sender: { id: "IG" } }]) expect(read(v)).toEqual({ kind: "invalid", reason: "identity" });
  });
  it("rejects missing, malformed and excessively long IDs", () => {
    for (const mid of [undefined, " M", "M\n", "x".repeat(1001)]) expect(read({ ...item, message: { mid, is_deleted: true } })).toEqual({ kind: "invalid", reason: "identity" });
  });
  it("rejects conflicting or nonboolean echo flags", () => {
    for (const is_echo of [true, "false", null]) expect(read({ ...item, message: { ...item.message, is_echo } })).toEqual({ kind: "invalid", reason: "direction" });
  });
  it("rejects absent, seconds, invalid and excessive future times", () => {
    for (const timestamp of [undefined, now / 1000, "bad", now + 86_400_001]) expect(read({ ...item, timestamp })).toEqual({ kind: "invalid", reason: "time" });
  });
});

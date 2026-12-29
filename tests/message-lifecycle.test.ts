import { describe, expect, it } from "vitest";
import { readMessageDeletion } from "../src/lib/meta/adapters/message-deletion";
import { compareMessageTime, decideHistoricalMessage, type ConversationVersion, type MessageVersion } from "../src/modules/conversations/message-lifecycle";
const now = Date.parse("2026-12-28T20:00:00.000Z");
const item = { sender: { id: "C" }, recipient: { id: "IG" }, timestamp: now, message: { mid: "M", is_deleted: true, text: "synthetic private content", attachments: [{ id: "secret" }] } };
const read = (value: unknown) => readMessageDeletion("instagram", "IG", value, now);
const inbound: MessageVersion = { id: "M", direction: "in", at: "2026-12-28T20:00:00.000Z", deleted: false };
const newer: MessageVersion = { ...inbound, id: "N", at: "2026-12-28T20:01:00.000Z" };
const conv: ConversationVersion = { latest: inbound, status: "replied", unsettledSend: false };

describe("reading a deletion notice", () => {
  it("returns only identity and time for inbound deletion", () => expect(read(item)).toEqual({ kind: "deletion", event: { type: "message_deleted", platform: "instagram", accountId: "IG", contactId: "C", messageId: "M", direction: "in", occurredAt: inbound.at } }));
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
describe("messages that are read later", () => {
  it("does not reopen an answered conversation for old inbound", () => expect(decideHistoricalMessage({ ...conv, latest: newer }, inbound)).toMatchObject({ order: "older", status: "replied", replacePreview: false, dispatch: false }));
  it("does not close a waiting conversation for an older owner message", () => expect(decideHistoricalMessage({ ...conv, latest: newer, status: "pending_approval" }, { ...inbound, direction: "out" })).toMatchObject({ status: "pending_approval", replacePreview: false, dispatch: false }));
  it("routes a newly recovered inbound to owner, never agent", () => expect(decideHistoricalMessage(conv, newer)).toMatchObject({ status: "needs_owner", replacePreview: true, dispatch: false }));
  it("preserves unsettled send and existing pending statuses", () => {
    expect(decideHistoricalMessage({ ...conv, unsettledSend: true }, newer).status).toBe("replied");
    for (const status of ["pending_approval", "needs_owner", "error", "new", "ignored"] as const) expect(decideHistoricalMessage({ ...conv, status }, newer).status).toBe(status);
  });
  it("does not use message IDs to break timestamp ties", () => expect(decideHistoricalMessage(conv, { ...inbound, id: "Z" })).toMatchObject({ order: "equal", status: "replied", replacePreview: false }));
  it("does not stage deleted messages or malformed dates", () => {
    expect(decideHistoricalMessage(conv, { ...newer, deleted: true }).store).toBe(false);
    expect(compareMessageTime("2026-02-30T20:00:00.000Z", null)).toBe("invalid");
    expect(compareMessageTime("2026-12-28T20:00:00Z", inbound.at)).toBe("invalid");
  });
  it("new historical conversations never enter new status", () => {
    expect(decideHistoricalMessage(null, inbound).status).toBe("needs_owner");
    expect(decideHistoricalMessage(null, { ...inbound, direction: "out" }).status).toBe("replied");
  });
});

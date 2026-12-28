import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelRow } from "../src/shared/types";

vi.mock("../src/lib/meta/graph", () => ({
  graph: vi.fn(), channelToken: vi.fn(() => "synthetic"), GraphNetworkError: Error,
}));
import { channelToken, graph } from "../src/lib/meta/graph";
import { parseRecoveryPage, readMessageRecoveryPage } from "../src/lib/meta/message-recovery";

const window = { since: "2026-01-02T00:00:00Z", until: "2026-01-02T12:00:00Z" };
const facebook = { platform: "facebook", status: "active", external_id: "PAGE", page_id: "PAGE", name: "Test", access_token: null } as const satisfies Partial<ChannelRow>;
const instagram = { ...facebook, platform: "instagram", external_id: "IG" } as const satisfies Partial<ChannelRow>;
const msg = (mid = "M", sender = "CUSTOMER", recipient = "PAGE", extra: Record<string, unknown> = {}) => ({
  id: mid, message: "synthetic text", created_time: "2026-01-02T02:00:00+0000", from: { id: sender, name: "not needed" }, to: { data: [{ id: recipient }] }, ...extra,
});
const payload = (data: unknown[], paging?: unknown) => ({ data: [{ id: "THREAD", messages: { data } }], ...(paging ? { paging } : {}) });
beforeEach(() => vi.clearAllMocks());

describe("bounded DM recovery reader", () => {
  it("reads both directions and preserves original timestamps and message ids", () => {
    const r = parseRecoveryPage(facebook, window, payload([msg("OUT", "PAGE", "CUSTOMER", { created_time: "2026-01-02T03:00:00Z" }), msg("IN")]));
    expect(r.scope).toBe("visible_page_only");
    expect(r.messages).toEqual([
      { type: "message", platform: "facebook", accountId: "PAGE", contactId: "CUSTOMER", messageId: "IN", text: "synthetic text", fromPage: false, createdAt: "2026-01-02T02:00:00.000Z", raw: null },
      expect.objectContaining({ messageId: "OUT", contactId: "CUSTOMER", fromPage: true, raw: null }),
    ]);
  });
  it("uses the Instagram account, not its linked Page, to establish direction", () => {
    const r = parseRecoveryPage(instagram, window, payload([msg("IN", "CUSTOMER", "IG"), msg("OUT", "IG", "CUSTOMER"), msg("WRONG", "PAGE", "IG"), msg("OTHER", "CUSTOMER", "PAGE")]));
    expect(r.messages.map((m) => [m.messageId, m.fromPage])).toEqual([["IN", false], ["OUT", true]]);
    expect(r.invalidMessages).toBe(2);
  });
  it("rejects ambiguous routing, malformed time and missing or excessive ids", () => {
    const r = parseRecoveryPage(facebook, window, payload([
      msg("both", "PAGE", "PAGE"), msg("neither", "C", "D"), msg("group", "C", "PAGE", { to: { data: [{ id: "PAGE" }, { id: "D" }] } }),
      msg("time", "C", "PAGE", { created_time: "garbage" }), msg("missing", "C", "PAGE", { from: null }),
      msg(" "), msg("a".repeat(1001)), msg("invalid-date", "C", "PAGE", { created_time: "2026-02-30T02:00:00Z" }),
    ]));
    expect(r.messages).toEqual([]);
    expect(r.invalidMessages).toBe(8);
  });
  it("does not invent text, and filters the fixed recovery window", () => {
    const r = parseRecoveryPage(facebook, window, payload([msg("old", "C", "PAGE", { created_time: "2026-01-01T23:59:59Z" }), msg("new", "C", "PAGE", { created_time: "2026-01-02T12:01:00Z" }), msg("empty", "C", "PAGE", { message: "" }), msg("unsupported", "C", "PAGE", { is_unsupported: true }), msg("valid")]));
    expect(r.messages.map((m) => m.messageId)).toEqual(["valid"]);
    expect(r.unsupportedMessages).toBe(2);
  });
  it("deduplicates exact messages and excludes conflicting copies", () => {
    const r = parseRecoveryPage(facebook, window, payload([msg("same"), msg("same"), msg("conflict"), msg("conflict", "OTHER", "PAGE"), msg("conflict")]));
    expect(r.messages.map((m) => m.messageId)).toEqual(["same"]);
    expect(r.duplicateMessages).toBe(3);
    expect(r.invalidMessages).toBe(1);
  });
  it("reports missing and truncated nested edges and never claims full coverage", () => {
    const r = parseRecoveryPage(facebook, window, { data: [
      { id: "T1", messages: { data: Array.from({ length: 20 }, (_, i) => msg(String(i))) } },
      { id: "T2", messages: { data: [], paging: { next: "not followed" } } },
      { id: "T3" }, { messages: { data: [msg("no-thread")] } },
    ] });
    expect(r.threadGaps).toBe(4);
    expect(r.messages).toHaveLength(20);
    expect(r.nextAfter).toBeNull();
    expect(r.scope).toBe("visible_page_only");
  });
  it("continues only with the opaque cursor, detects a missing or repeated continuation", () => {
    const p = payload([], { next: "https://untrusted.invalid/path", cursors: { after: "CURSOR" } });
    expect(parseRecoveryPage(facebook, window, p)).toMatchObject({ nextAfter: "CURSOR", outerGap: false });
    expect(parseRecoveryPage(facebook, { ...window, after: "CURSOR" }, p)).toMatchObject({ nextAfter: null, outerGap: true });
    expect(parseRecoveryPage(facebook, window, payload([], { next: "present" }))).toMatchObject({ nextAfter: null, outerGap: true });
    expect(parseRecoveryPage(facebook, window, payload([], { cursors: { after: "CURSOR" } }))).toMatchObject({ nextAfter: null, outerGap: false });
    expect(parseRecoveryPage(facebook, window, payload([], "malformed"))).toMatchObject({ nextAfter: null, outerGap: true });
  });
  it("makes one scoped Graph read and never follows a provider paging URL", async () => {
    vi.mocked(graph).mockResolvedValueOnce(payload([msg("IN", "C", "IG")], { next: "https://untrusted.invalid/path", cursors: { after: "NEXT" } }));
    const r = await readMessageRecoveryPage(instagram, { ...window, after: "CURRENT" });
    expect(channelToken).toHaveBeenCalledWith(instagram);
    expect(graph).toHaveBeenCalledTimes(1);
    expect(graph).toHaveBeenCalledWith("PAGE/conversations", "synthetic", { params: { platform: "instagram", limit: "10", fields: "id,messages.limit(20){id,message,created_time,from,to,is_unsupported}", after: "CURRENT" } });
    expect(r.nextAfter).toBe("NEXT");
  });
  it("rejects an invalid window, channel or cursor before an external call and rejects oversized responses", async () => {
    await expect(readMessageRecoveryPage(facebook, { ...window, since: "2025-01-01T00:00:00Z" })).rejects.toThrow("invalid recovery window");
    await expect(readMessageRecoveryPage({ ...facebook, status: "disconnected" }, window)).rejects.toThrow("invalid recovery channel");
    await expect(readMessageRecoveryPage(facebook, { ...window, after: "\n" })).rejects.toThrow("invalid recovery cursor");
    expect(graph).not.toHaveBeenCalled();
    expect(() => parseRecoveryPage(facebook, window, { data: Array.from({ length: 11 }, () => ({})) })).toThrow("invalid recovery page");
  });
  it("preserves provider failure semantics for the future caller", async () => {
    const failure = new Error("synthetic rate limit");
    vi.mocked(graph).mockRejectedValueOnce(failure);
    await expect(readMessageRecoveryPage(facebook, window)).rejects.toBe(failure);
    expect(graph).toHaveBeenCalledTimes(1);
  });
});

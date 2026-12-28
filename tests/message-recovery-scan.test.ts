import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelRow } from "../src/shared/types";

vi.mock("../src/lib/meta/graph", () => ({
  graph: vi.fn(), channelToken: vi.fn(() => "synthetic"), GraphNetworkError: Error,
}));
import { graph } from "../src/lib/meta/graph";
import { readMessageRecoveryWindow } from "../src/lib/meta/message-recovery";

const window = { since: "2026-01-02T00:00:00Z", until: "2026-01-02T12:00:00Z" };
const channel = { platform: "instagram", status: "active", external_id: "IG", page_id: "PAGE", name: "Test", access_token: null } as const satisfies Partial<ChannelRow>;
const message = (id: string, extra: Record<string, unknown> = {}) => ({ id, message: "synthetic", created_time: "2026-01-02T02:00:00Z", from: { id: "C" }, to: { data: [{ id: "IG" }] }, ...extra });
const page = (data: unknown[], after?: string) => ({ data: [{ id: "T", messages: { data } }], ...(after ? { paging: { next: "never-follow-this", cursors: { after } } } : {}) });
const scan = (options?: Parameters<typeof readMessageRecoveryWindow>[2]) => readMessageRecoveryWindow(channel, window, options);
async function finish<T>(p: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return p;
}
beforeEach(() => { vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-03T00:00:00Z")); });
afterEach(() => vi.useRealTimers());

describe("inactive bounded recovery scan", () => {
  it("scans sequentially, spaces requests, deduplicates and orders across pages", async () => {
    const times: number[] = [];
    vi.mocked(graph).mockImplementationOnce(async () => { times.push(Date.now()); return page([message("B")], "A"); })
      .mockImplementationOnce(async () => { times.push(Date.now()); return page([message("B"), message("A", { created_time: "2026-01-02T01:00:00Z" })]); });
    const r = await finish(scan());
    expect(r).toMatchObject({ scope: "visible_scan_only", stop: "end_of_visible_edge", pagesRead: 2, eligibleForStaging: true, duplicateMessages: 1 });
    expect(r.candidates.map((m) => m.messageId)).toEqual(["A", "B"]);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(600);
    expect(vi.mocked(graph).mock.calls[1][2]?.params?.after).toBe("A");
    expect(r).not.toHaveProperty("nextAfter");
  });
  it("withholds all candidates when the page budget ends before the visible edge", async () => {
    vi.mocked(graph).mockResolvedValue(page([message("M")], "NEXT"));
    expect(await finish(scan({ maxPages: 1 }))).toMatchObject({ stop: "page_budget", eligibleForStaging: false, candidates: [], pagesRead: 1 });
    expect(graph).toHaveBeenCalledTimes(1);
  });
  it("detects a non-adjacent cursor cycle", async () => {
    vi.mocked(graph).mockResolvedValueOnce(page([], "A")).mockResolvedValueOnce(page([], "B")).mockResolvedValueOnce(page([], "A"));
    expect(await finish(scan())).toMatchObject({ stop: "cursor_cycle", eligibleForStaging: false, pagesRead: 3 });
  });
  it("withholds conflicting duplicates across pages even if a later copy matches", async () => {
    vi.mocked(graph).mockResolvedValueOnce(page([message("M")], "A"))
      .mockResolvedValueOnce(page([message("M", { message: "different" })], "B"))
      .mockResolvedValueOnce(page([message("M"), message("SAFE")]));
    expect(await finish(scan())).toMatchObject({ stop: "end_of_visible_edge", conflictingMessages: 1, duplicateMessages: 2, eligibleForStaging: false, candidates: [] });
  });
  it("withholds candidates for nested gaps and invalid or unsupported messages", async () => {
    vi.mocked(graph).mockResolvedValueOnce({ data: [{ id: "T", messages: { data: [message("M"), message("BAD", { from: null }), message("EMPTY", { message: "" })], paging: [] } }] });
    expect(await finish(scan())).toMatchObject({ threadGaps: 1, invalidMessages: 1, unsupportedMessages: 1, eligibleForStaging: false, candidates: [] });
  });
  it("treats an outer edge at the requested limit without continuation as ambiguous", async () => {
    vi.mocked(graph).mockResolvedValueOnce({ data: Array.from({ length: 10 }, (_, i) => ({ id: `T${i}`, messages: { data: [] } })) });
    expect(await finish(scan())).toMatchObject({ stop: "outer_gap", eligibleForStaging: false, candidates: [] });
  });
  it("does not start another read without its full timeout reserve", async () => {
    vi.mocked(graph).mockResolvedValueOnce(page([message("M")], "A"));
    expect(await finish(scan({ budgetMs: 20_000 }))).toMatchObject({ stop: "deadline", pagesRead: 1, eligibleForStaging: false, candidates: [] });
    expect(graph).toHaveBeenCalledTimes(1);
  });
  it("does not retry a provider failure or return partial results", async () => {
    const failure = new Error("synthetic provider failure");
    vi.mocked(graph).mockResolvedValueOnce(page([message("M")], "A")).mockRejectedValueOnce(failure);
    const assertion = expect(scan()).rejects.toBe(failure);
    await vi.runAllTimersAsync();
    await assertion;
    expect(graph).toHaveBeenCalledTimes(2);
  });
  it("rejects caller cursors and excessive budgets before network access", async () => {
    await expect(readMessageRecoveryWindow(channel, { ...window, after: "SAVED" })).rejects.toThrow("without a cursor");
    await expect(scan({ maxPages: 6 })).rejects.toThrow("invalid recovery scan budget");
    await expect(scan({ budgetMs: 120_001 })).rejects.toThrow("invalid recovery scan budget");
    expect(graph).not.toHaveBeenCalled();
  });
});

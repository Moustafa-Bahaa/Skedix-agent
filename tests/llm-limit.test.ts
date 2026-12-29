import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { classifyFailure } from "../src/modules/events/failures";

const write = vi.fn();
vi.mock("../src/lib/llm/gemini", () => ({ geminiProvider: { write: (a: unknown) => write(a), fast: (a: unknown) => write(a) } }));
vi.mock("../src/config", () => ({ processingMode: () => "full", llmConfig: () => ({ provider: "gemini", gemini: { writerModel: "w", fastModel: "f" } }) }));

import { CALL_LIMIT_MS, fastStructured, writeStructured } from "../src/lib/llm";

const args = { purpose: "classify" as const, system: "s", prompt: "p", schema: z.object({}) };

beforeEach(() => {
  write.mockReset();
  // AbortSignal.timeout runs on a real clock: make it a short one.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    expect(ms).toBe(CALL_LIMIT_MS);
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException("timed out", "TimeoutError")), 20);
    return c.signal;
  });
});
afterEach(() => vi.restoreAllMocks());

it("a model that never answers ends as a failure worth trying again", async () => {
  write.mockReturnValue(new Promise(() => {}));
  for (const call of [writeStructured, fastStructured]) {
    const err = await call(args).catch((e: Error) => e);
    expect(classifyFailure(err)).toMatchObject({ kind: "service", retryable: true, message: "the model did not answer in 90s" });
  }
  expect(write.mock.calls[0][0].signal.aborted).toBe(true); // the call itself is told to stop
});

it("the model's own errors and answers pass as they are", async () => {
  write.mockRejectedValueOnce(new Error("busy"));
  await expect(writeStructured(args)).rejects.toThrow("busy");
  write.mockResolvedValueOnce({ data: 1, model: "m", usage: { input_tokens: 1, output_tokens: 1 } });
  expect(await writeStructured(args)).toEqual({ data: 1, model: "m", usage: { input_tokens: 1, output_tokens: 1 } });
});

it("a caller with a limit of its own keeps it", async () => {
  const own = new AbortController().signal;
  write.mockResolvedValueOnce({ data: 1, model: "m", usage: { input_tokens: 1, output_tokens: 1 } });
  await writeStructured({ ...args, signal: own });
  expect(write.mock.calls[0][0].signal).toBe(own);
  expect(AbortSignal.timeout).not.toHaveBeenCalled();
});

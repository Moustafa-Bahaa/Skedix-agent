import { expect, it, vi } from "vitest";
import { z } from "zod";

const generateContent = vi.fn();
vi.mock("@google/genai", async (orig) => ({ ...(await orig<object>()), GoogleGenAI: class { models = { generateContent }; } }));
import "./helpers/world";
import { geminiProvider } from "../src/lib/llm/gemini";

it("a stopped run doesn't wait for Gemini's retry pauses, and doesn't call it again", async () => {
  generateContent.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));
  const stop = new AbortController();
  const started = Date.now();
  const call = geminiProvider.fast({ purpose: "classify" as const, system: "s", prompt: "p", schema: z.object({}), signal: stop.signal });
  setTimeout(() => stop.abort(), 30);
  await expect(call).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(2000); // the first pause is 5 seconds
  expect(generateContent).toHaveBeenCalledTimes(1);
  expect(generateContent.mock.calls[0][0].config.abortSignal).toBe(stop.signal);
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { geminiSays, newWorld, world } from "./helpers/world";

/** From the environment variable to the provider, with nothing of ours pretended. */

const args = { purpose: "classify" as const, system: "s", prompt: "p", schema: z.object({ category: z.string() }) };
/** The app as it starts with this environment. */
async function start(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return { config: await import("../src/config"), llm: await import("../src/lib/llm") };
}

let asked = 0;
beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  await newWorld();
  asked = 0;
  world.modelHost = (body) => (asked++, geminiSays(body));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("PROCESSING_MODE", () => {
  it.each([undefined, "", " ", "FULL", "Full", "full ", "true", "1", "on", "fulll", "observe"])("%j means observe: no key is needed, and no provider is asked", async (value) => {
    const { config, llm } = await start({ PROCESSING_MODE: value, GEMINI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined });
    expect(config.processingMode()).toBe("observe");
    expect(config.databaseConfig().url).toBe("http://db.test"); // the rest of the settings are read as usual
    for (const ask of [llm.writeStructured, llm.fastStructured]) await expect(ask(args)).rejects.toMatchObject({ errorCode: "ai_disabled", status: 503 });
    expect(asked).toBe(0);
    expect(await world.rows("llm_calls")).toEqual([]);
  });

  it("a key that is there changes nothing, whichever provider is set", async () => {
    for (const AI_PROVIDER of ["gemini", "claude", "openai"]) {
      const { llm } = await start({ PROCESSING_MODE: undefined, AI_PROVIDER, GEMINI_API_KEY: "x", ANTHROPIC_API_KEY: "x", OPENAI_API_KEY: "x" });
      await expect(llm.fastStructured(args)).rejects.toMatchObject({ errorCode: "ai_disabled" });
    }
    expect(asked).toBe(0);
  });

  it("only full asks the provider, and then its key is required as before", async () => {
    const { config, llm } = await start({ PROCESSING_MODE: "full" });
    expect(config.processingMode()).toBe("full");
    await llm.fastStructured(args);
    expect(asked).toBe(1);
    for (const [AI_PROVIDER, key] of [["gemini", "GEMINI_API_KEY"], ["claude", "ANTHROPIC_API_KEY"], ["openai", "OPENAI_API_KEY"], ["openai", "OPENAI_WRITER_MODEL"]]) {
      const { config: broken } = await start({ PROCESSING_MODE: "full", AI_PROVIDER, [key]: "" });
      expect(() => broken.processingMode()).toThrow(key);
    }
  });

  it("the refusal is not a failure worth trying again", async () => {
    vi.resetModules();
    const [{ classifyFailure }, { AiDisabledError, AutomationDisabledError }] = [await import("../src/modules/events/failures"), await import("../src/lib/processing-mode")];
    for (const err of [new AiDisabledError(), new AutomationDisabledError()]) expect(classifyFailure(err).retryable).toBe(false);
  });
});

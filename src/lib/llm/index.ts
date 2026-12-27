import type { z } from "zod";
import { llmConfig } from "@/config";
import { unlessAborted } from "@/shared/abort";
import { claudeProvider } from "./claude";
import { geminiProvider } from "./gemini";
import type { LlmProvider, ProviderName, StructuredArgs } from "./types";

export { AiRefusalError, type StructuredResult, type Usage } from "./types";

/**
 * One switch for the AI provider: AI_PROVIDER=gemini (default, free tier for testing)
 * or AI_PROVIDER=claude. Callers never import a provider directly. A new provider is a
 * file with an LlmProvider, a line here, and its section in config.
 */
const providers: Record<ProviderName, LlmProvider> = { claude: claudeProvider, gemini: geminiProvider };

const provider = () => providers[llmConfig().provider];

/** The providers' own limit is minutes long. A call nobody else limits must end while its route can still record it. */
export const CALL_LIMIT_MS = 90_000;

async function limited<T>(call: (signal: AbortSignal) => Promise<T>, own?: AbortSignal): Promise<T> {
  if (own) return call(own);
  const signal = AbortSignal.timeout(CALL_LIMIT_MS);
  try {
    return await unlessAborted(call(signal), signal);
  } catch (err) {
    if (!signal.aborted) throw err;
    // 408, so that it counts as a service that may answer later.
    throw Object.assign(new Error(`the model did not answer in ${CALL_LIMIT_MS / 1000}s`), { status: 408 });
  }
}

export const writeStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => limited((signal) => provider().write({ ...args, signal }), args.signal);
export const fastStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => limited((signal) => provider().fast({ ...args, signal }), args.signal);

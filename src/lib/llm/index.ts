import type { z } from "zod";
import { llmConfig } from "@/config";
import { classifyFailure } from "@/modules/events/failures";
import { unlessAborted } from "@/shared/abort";
import { recordLlmCall } from "../llm-log";
import { requireAi } from "../processing-mode";
import { claudeProvider } from "./claude";
import { geminiProvider } from "./gemini";
import { openaiProvider } from "./openai";
import { AiRefusalError, type LlmProvider, type ProviderName, type StructuredArgs, type StructuredResult } from "./types";

export { AiRefusalError, type StructuredResult, type Usage } from "./types";

/**
 * One switch for the AI provider: AI_PROVIDER=gemini (default, free tier for testing)
 * AI_PROVIDER=claude or AI_PROVIDER=openai. The one that is set is the only one asked: when it
 * fails, nobody else gets the message. Callers never import a provider directly. A new provider is a
 * file with an LlmProvider, a line here, and its section in config.
 */
const providers: Record<ProviderName, LlmProvider> = { claude: claudeProvider, gemini: geminiProvider, openai: openaiProvider };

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

/** One call, timed and put on record however it ends. In observe mode there is no call: this is the only way to a provider. */
async function call<S extends z.ZodType>(how: "write" | "fast", args: StructuredArgs<S>): Promise<StructuredResult<z.infer<S>>> {
  requireAi();
  const { provider: name, ...models } = llmConfig();
  const about = { purpose: args.purpose, provider: name };
  const asked = how === "write" ? models[name].writerModel : models[name].fastModel;
  const started = Date.now();
  try {
    const r = await limited((signal) => provider()[how]({ ...args, signal }), args.signal);
    await recordLlmCall({ ...about, model: r.model, status: "ok", error_kind: null, ms: Date.now() - started, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens });
    return r;
  } catch (err) {
    const status = err instanceof AiRefusalError ? "refused" : args.signal?.aborted && (args.signal.reason as { ending?: string } | undefined)?.ending !== "timed_out" ? "cancelled" : "failed";
    await recordLlmCall({ ...about, model: asked, status, error_kind: status === "cancelled" ? null : classifyFailure(err).kind, ms: Date.now() - started, input_tokens: 0, output_tokens: 0 });
    throw err;
  }
}

export const writeStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => call("write", args);
export const fastStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => call("fast", args);

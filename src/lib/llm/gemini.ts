import { setTimeout as sleep } from "node:timers/promises";
import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { z } from "zod";
import { llmConfig } from "@/config";
import { AiRefusalError, type LlmProvider, type StructuredArgs, type StructuredResult } from "./types";

let client: GoogleGenAI | null = null;

function gemini(): GoogleGenAI {
  if (!client) client = new GoogleGenAI({ apiKey: llmConfig().gemini.apiKey });
  return client;
}

const BLOCKED_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"]);

const THINKING: Record<"low" | "medium" | "high", ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

/** Thinking tokens count against maxOutputTokens on Gemini, so leave room for them. */
const THINKING_HEADROOM = 8000;

/** Exported for tests: turn a Gemini response into validated data or a clear error. */
export function parseGeminiResponse<S extends z.ZodType>(
  res: GenerateContentResponse,
  schema: S,
): z.infer<S> {
  const blockReason = res.promptFeedback?.blockReason;
  if (blockReason) throw new AiRefusalError("gemini", String(blockReason));
  const finish = res.candidates?.[0]?.finishReason;
  if (finish && BLOCKED_FINISH.has(String(finish))) throw new AiRefusalError("gemini", String(finish));
  const text = res.text;
  if (!text) throw new Error(`No output from Gemini (finishReason: ${finish ?? "unknown"})`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Gemini returned invalid JSON (finishReason: ${finish ?? "unknown"})`);
  }
  return schema.parse(json);
}

/** Free-tier rate limits (429) and brief overloads (500/503) are worth one or two more tries. */
const RETRY_DELAYS_MS = [5_000, 20_000];

function isRetryable(err: unknown) {
  const status = (err as { status?: number })?.status;
  return status === 429 || status === 500 || status === 503;
}

async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted || attempt >= RETRY_DELAYS_MS.length || !isRetryable(err)) throw err;
      await sleep(RETRY_DELAYS_MS[attempt], undefined, { signal });
    }
  }
}

async function generate<S extends z.ZodType>(
  model: string,
  args: StructuredArgs<S>,
  defaults: { maxTokens: number; effort: "low" | "medium" | "high" },
): Promise<StructuredResult<z.infer<S>>> {
  const res = await withRetry(() =>
    gemini().models.generateContent({
    model,
    contents: args.prompt,
    config: {
      systemInstruction: args.system,
      maxOutputTokens: (args.maxTokens ?? defaults.maxTokens) + THINKING_HEADROOM,
      thinkingConfig: { thinkingLevel: THINKING[args.effort ?? defaults.effort] },
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(args.schema),
      abortSignal: args.signal,
    },
    }),
    args.signal,
  );
  const data = parseGeminiResponse(res, args.schema);
  return {
    data,
    model: res.modelVersion ?? model,
    usage: {
      input_tokens: res.usageMetadata?.promptTokenCount ?? 0,
      output_tokens:
        (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0),
    },
  };
}

function geminiWrite<S extends z.ZodType>(args: StructuredArgs<S>) {
  return generate(llmConfig().gemini.writerModel, args, { maxTokens: 8000, effort: "medium" });
}

function geminiFast<S extends z.ZodType>(args: StructuredArgs<S>) {
  return generate(llmConfig().gemini.fastModel, args, { maxTokens: 2000, effort: "low" });
}

export const geminiProvider: LlmProvider = { write: geminiWrite, fast: geminiFast };

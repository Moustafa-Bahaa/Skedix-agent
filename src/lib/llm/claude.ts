import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { llmConfig } from "@/config";
import { AiRefusalError, type LlmProvider, type StructuredArgs, type StructuredResult } from "./types";

let client: Anthropic | null = null;

function claude(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: llmConfig().claude.apiKey });
  return client;
}

/** Writer model (Sonnet): structured outputs with server-side fallback on refusals. */
async function claudeWrite<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  const res = await claude().beta.messages.parse({
    model: llmConfig().claude.writerModel,
    max_tokens: args.maxTokens ?? 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    cache_control: { type: "ephemeral" },
    system: args.system,
    output_config: { effort: args.effort ?? "medium", format: betaZodOutputFormat(args.schema) },
    messages: [{ role: "user", content: args.prompt }],
  }, { signal: args.signal });
  if (res.stop_reason === "refusal") throw new AiRefusalError("claude", res.stop_details?.category);
  if (!res.parsed_output) throw new Error(`No structured output (stop_reason: ${res.stop_reason})`);
  return { data: res.parsed_output as z.infer<S>, model: res.model, usage: res.usage };
}

/** Fast model (Haiku): no server-side fallback, so a refusal is surfaced to the caller. */
async function claudeFast<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  const res = await claude().messages.parse({
    model: llmConfig().claude.fastModel,
    max_tokens: args.maxTokens ?? 2000,
    cache_control: { type: "ephemeral" },
    system: args.system,
    output_config: { effort: args.effort ?? "low", format: zodOutputFormat(args.schema) },
    messages: [{ role: "user", content: args.prompt }],
  }, { signal: args.signal });
  if (res.stop_reason === "refusal") throw new AiRefusalError("claude", res.stop_details?.category);
  if (!res.parsed_output) throw new Error(`No structured output (stop_reason: ${res.stop_reason})`);
  return { data: res.parsed_output as z.infer<S>, model: res.model, usage: res.usage };
}

export const claudeProvider: LlmProvider = { write: claudeWrite, fast: claudeFast };

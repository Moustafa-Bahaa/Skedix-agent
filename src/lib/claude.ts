import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { env } from "./env";

let client: Anthropic | null = null;

export function claude(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: env().ANTHROPIC_API_KEY });
  return client;
}

export class ClaudeRefusalError extends Error {
  constructor(public category: string | null | undefined) {
    super(`Claude declined the request (category: ${category ?? "unknown"})`);
  }
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null };

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: Usage;
}

interface StructuredArgs<S extends z.ZodType> {
  system: string; // stable text: cached
  prompt: string; // per-request text
  schema: S;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}

/**
 * Writer model (Sonnet 5.5): captions, weekly plan, technical replies, reports.
 * Uses structured outputs and server-side fallback on refusals.
 */
export async function writeStructured<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  const res = await claude().beta.messages.parse({
    model: env().CLAUDE_WRITER_MODEL,
    max_tokens: args.maxTokens ?? 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    cache_control: { type: "ephemeral" },
    system: args.system,
    output_config: { effort: args.effort ?? "medium", format: betaZodOutputFormat(args.schema) },
    messages: [{ role: "user", content: args.prompt }],
  });
  if (res.stop_reason === "refusal") throw new ClaudeRefusalError(res.stop_details?.category);
  if (!res.parsed_output) throw new Error(`No structured output (stop_reason: ${res.stop_reason})`);
  return { data: res.parsed_output as z.infer<S>, model: res.model, usage: res.usage };
}

/**
 * Fast model (Haiku 5.5): high-volume comment classification and short replies.
 * Haiku has no server-side fallback, so a refusal is surfaced to the caller.
 */
export async function fastStructured<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  const res = await claude().messages.parse({
    model: env().CLAUDE_FAST_MODEL,
    max_tokens: args.maxTokens ?? 2000,
    cache_control: { type: "ephemeral" },
    system: args.system,
    output_config: { effort: args.effort ?? "low", format: zodOutputFormat(args.schema) },
    messages: [{ role: "user", content: args.prompt }],
  });
  if (res.stop_reason === "refusal") throw new ClaudeRefusalError(res.stop_details?.category);
  if (!res.parsed_output) throw new Error(`No structured output (stop_reason: ${res.stop_reason})`);
  return { data: res.parsed_output as z.infer<S>, model: res.model, usage: res.usage };
}

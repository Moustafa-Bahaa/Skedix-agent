import type { z } from "zod";

/** Raised when the model declines or the provider blocks the request. */
export class AiRefusalError extends Error {
  constructor(
    public provider: "claude" | "gemini",
    public category: string | null | undefined,
  ) {
    super(`${provider} declined the request (category: ${category ?? "unknown"})`);
  }
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: Usage;
}

export interface StructuredArgs<S extends z.ZodType> {
  system: string; // stable text (cached where the provider supports it)
  prompt: string; // per-request text
  schema: S;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}

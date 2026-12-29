import type { z } from "zod";
import { AppError } from "@/shared/errors";

export type ProviderName = "claude" | "gemini" | "openai";

/** Raised when the model declines or the provider blocks the request. */
export class AiRefusalError extends AppError {
  constructor(
    /** "mock": the stand-in of the playground, which is never a provider of the app. */
    public provider: ProviderName | "mock",
    public category: string | null | undefined,
  ) {
    super(502, `${provider} declined the request (category: ${category ?? "unknown"})`);
  }
}

/** The model answered, but not with what it was asked for. Trying again may help; using the answer never does. */
export class InvalidOutputError extends Error {}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: Usage;
}

/** What a call is for. Goes on record, so that time and cost can be told apart. */
export type Purpose = "classify" | "draft" | "assist" | "caption" | "plan" | "report";

export interface StructuredArgs<S extends z.ZodType> {
  purpose: Purpose;
  system: string; // stable text (cached where the provider supports it)
  prompt: string; // per-request text
  schema: S;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Gives up on the call (and on trying it again) when it fires. */
  signal?: AbortSignal;
}

/** What a model provider must do. Both calls return data that already fits the schema, or throw. */
export interface LlmProvider {
  /** Writer model: captions, weekly plan, technical replies, reports. */
  write<S extends z.ZodType>(args: StructuredArgs<S>): Promise<StructuredResult<z.infer<S>>>;
  /** Fast model: high-volume comment classification and short replies. */
  fast<S extends z.ZodType>(args: StructuredArgs<S>): Promise<StructuredResult<z.infer<S>>>;
}

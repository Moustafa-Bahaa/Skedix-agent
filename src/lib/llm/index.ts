import type { z } from "zod";
import { env } from "../env";
import { claudeFast, claudeWrite } from "./claude";
import { geminiFast, geminiWrite } from "./gemini";
import type { StructuredArgs, StructuredResult } from "./types";

export { AiRefusalError, type StructuredResult } from "./types";

/**
 * One switch for the AI provider: AI_PROVIDER=gemini (default, free tier for testing)
 * or AI_PROVIDER=claude. Callers never import a provider directly.
 */

/** Writer model: captions, weekly plan, technical replies, reports. */
export function writeStructured<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  return env().AI_PROVIDER === "claude" ? claudeWrite(args) : geminiWrite(args);
}

/** Fast model: high-volume comment classification and short replies. */
export function fastStructured<S extends z.ZodType>(
  args: StructuredArgs<S>,
): Promise<StructuredResult<z.infer<S>>> {
  return env().AI_PROVIDER === "claude" ? claudeFast(args) : geminiFast(args);
}

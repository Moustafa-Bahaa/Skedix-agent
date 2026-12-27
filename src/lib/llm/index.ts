import type { z } from "zod";
import { llmConfig } from "@/config";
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

export const writeStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => provider().write(args);
export const fastStructured = <S extends z.ZodType>(args: StructuredArgs<S>) => provider().fast(args);

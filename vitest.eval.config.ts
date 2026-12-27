import { existsSync } from "node:fs";
import { mergeConfig } from "vitest/config";
import base from "./vitest.config";

// The key of the model comes from .env.local. Everything else that file names is replaced by
// tests/helpers/world.ts, so an evaluation can't reach the live database, Meta or Telegram.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (process.env.EVAL_DRY) Object.assign(process.env, { GEMINI_API_KEY: "dry", AI_PROVIDER: "gemini" });
process.env.EVAL_LIVE = "1";
delete process.env.TEST_POSTGREST_URL;
const key = process.env.AI_PROVIDER === "claude" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
if (!process.env[key]) throw new Error(`Put ${key} in .env.local first, or try the way through with EVAL_DRY=1`);

export default mergeConfig(base, { test: { include: ["evals/**/*.eval.ts"], fileParallelism: false } });

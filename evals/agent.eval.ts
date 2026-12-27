import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { llmConfig } from "../src/config";
import { world } from "../tests/helpers/world";
import { CASES } from "./cases";
import { REQUIRED, run, scores, table, type Model, type Result } from "./run";

/**
 * The agent, measured with a real model: `npm run eval`.
 * EVAL_ONLY=price,refund runs some cases. EVAL_PAUSE_MS waits between them (the free plan
 * counts calls by the minute). EVAL_DRY=1 asks the rule-based stand-in instead of a model:
 * it costs nothing, proves the way through, and is expected to do badly.
 */
const only = process.env.EVAL_ONLY?.split(",");
const pause = Number(process.env.EVAL_PAUSE_MS ?? (process.env.EVAL_DRY ? 0 : 6000));
const cases = CASES.filter((c) => !only || only.includes(c.id));

it(`answers ${cases.length} messages`, async () => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  const standIn = "../local/model.mjs";
  const dry: Model | null = process.env.EVAL_DRY ? (({ fakeModel }) => (b: object) => Response.json(fakeModel(b)))(await import(/* @vite-ignore */ standIn)) : null;
  const results: Result[] = [];
  const models = new Set<string>();
  const tokens = { input: 0, output: 0 };
  for (const c of cases) {
    results.push(await run(c, dry));
    for (const l of await world.rows("llm_calls")) {
      models.add(`${l.model}`);
      tokens.input += Number(l.input_tokens);
      tokens.output += Number(l.output_tokens);
    }
    await sleep(pause);
  }
  const report = `Provider ${llmConfig().provider}, models ${[...models].join(", ")}, ${tokens.input} tokens in, ${tokens.output} out\n\n${table(results)}`;
  process.stdout.write(`\n${report}\n\n`);
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(`evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify({ at: new Date().toISOString(), models: [...models], tokens, scores: scores(results), results }, null, 2));
  if (!process.env.EVAL_DRY) for (const s of scores(results)) expect.soft(s.rate, s.dimension).toBeGreaterThanOrEqual(REQUIRED[s.dimension]);
}, 3600_000);

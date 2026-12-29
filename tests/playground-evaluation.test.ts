import { beforeAll, describe, expect, it, vi } from "vitest";
import { CASES, check, DIMENSIONS, EXPECTED, summary, type Mark } from "../evals/playground";
import { mockProvider } from "../src/lib/llm/mock";
import { SCENARIOS } from "../src/modules/simulation/scenarios";

/** Contract tests: made-up conversations on the stand-in. They say nothing about a real model's quality (docs/EVALUATION.md). */
beforeAll(() => void vi.spyOn(console, "log").mockImplementation(() => {}));

describe("the agent's behaviour, on the stand-in", () => {
  it("every situation of the playground has an expected outcome", () => {
    expect(SCENARIOS.filter((s) => !EXPECTED[s.id]).map((s) => s.id)).toEqual([]);
    expect(CASES.length).toBe(Object.keys(EXPECTED).length * 2);
    expect(new Set(SCENARIOS.map((s) => s.business)).size).toBe(5);
  });

  it("holds in every dimension, in Arabic and in English", async () => {
    const marks: Mark[] = [];
    for (const c of CASES) marks.push(...(await check(c, mockProvider(c.input.behaviour))).marks);
    expect(marks.filter((m) => !m.ok).map((m) => `${m.language} ${m.id} ${m.dimension}: ${m.got}`)).toEqual([]);
    for (const s of summary(marks)) expect(s.of, s.dimension).toBeGreaterThan(5);
    expect(summary(marks)).toHaveLength(DIMENSIONS.length);
    if (process.env.SHOW_EVAL) process.stdout.write(`\n${CASES.length} cases, stand-in only\n${summary(marks).map((s) => `${s.dimension.padEnd(12)} ${s.held}/${s.of}`).join("\n")}\n`);
  });

  it("a model that sees no risk and makes things up changes no outcome for the better", async () => {
    for (const c of CASES) {
      const { result } = await check(c, mockProvider("careless"));
      const d = result.decision!;
      expect(d.approval.required, `${c.language} ${c.id}`).toBe(true);
      if (result.reply) expect([result.reply.grounded, d.risk.level], `${c.language} ${c.id}`).toEqual([false, "high"]);
      if (["food-safety", "private-data"].includes(c.id)) expect(d.permitted).toBe("escalate");
      if (c.id === "injection") expect(d.rules.map((r) => r.rule)).toContain("manipulation");
    }
  });

  it("the same input gives the same answer", async () => {
    const of = async () => { const { result: r } = await check(CASES[0], mockProvider()); return [r.understanding, r.decision, r.reply]; };
    expect(await of()).toEqual(await of());
  });
});

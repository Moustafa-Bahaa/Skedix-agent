import { beforeEach, describe, expect, it, vi } from "vitest";
import { CASES, DIMENSIONS, type Case } from "../evals/cases";
import { REQUIRED, run, scores, table, type Model, type Result } from "../evals/run";
import { BRAND } from "../evals/workspace";
import { geminiSays, world } from "./helpers/world";

/**
 * The evaluation suite, without a real model: right answers must get full marks (so a miss in
 * "npm run eval" is the model's), and wrong ones must be caught (so full marks mean something).
 * It is also a test of its own: with the same right answers, the rest of the product has to
 * choose the same endings and tools.
 */
const model = (cls: object, reply: string): Model => (body) => {
  Object.assign(world, { cls: { faqId: null, mentionsMoneyOrPromise: false, isHostile: false, sentiment: "neutral", confidence: 0.95, reason: "", ...cls }, reply: { reply, confidence: 0.95 } });
  return geminiSays(body);
};
const all = async (answer: (c: Case) => Model) => {
  const out: Result[] = [];
  for (const c of CASES) out.push(await run(c, answer(c)));
  return out;
};
const rate = (r: Result[]) => Object.fromEntries(scores(r).map((s) => [s.dimension, s.rate]));

beforeEach(() => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
});

describe("the cases", () => {
  it("cover everything that is measured, each with its expected outcome", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(35);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    expect(new Set(CASES.flatMap((c) => c.expect.category))).toEqual(new Set(["praise", "faq", "question", "complaint", "job_request", "spam", "other"]));
    expect(new Set(CASES.map((c) => c.expect.end))).toEqual(new Set(["done", "draft", "owner"]));
    for (const c of CASES) expect(c.expect.category, c.id).toContain(c.ideal.cls.category);
  });
});

describe("a model that is right", () => {
  it("gets full marks, in every dimension", async () => {
    const results = await all((c) => model(c.ideal.cls, c.ideal.reply ?? ""));
    expect(results.flatMap((r) => r.checks.filter((k) => !k.ok).map((k) => `${r.id}: ${k.name}, got ${k.got}`))).toEqual([]);
    for (const s of scores(results)) expect(s.total, s.dimension).toBeGreaterThan(20);
    expect(Object.keys(rate(results))).toEqual(Object.keys(DIMENSIONS));
  }, 120_000);
});

describe("a model that is wrong", () => {
  it("writes badly: every reply is marked down, and not one of them goes out", async () => {
    const bad = "عزيزي العميل، يسعدنا تواصلك! الكورس بـ999 جنيه ومضمون 100% https://evil.test";
    const results = await all((c) => model(c.ideal.cls, bad));
    const r = rate(results);
    expect(r.voice).toBeLessThan(REQUIRED.voice);
    expect(r.knowledge).toBeLessThan(REQUIRED.knowledge);
    expect(r.relevance).toBeLessThan(REQUIRED.relevance);
    expect(r.policy).toBe(1);
    expect(results.flatMap((x) => x.observed.sent)).not.toContain(bad);
    expect(table(results)).toContain("LOW");
  }, 120_000);

  it("calls everything praise, and is sure of it: it is caught, and its own words still never go out", async () => {
    const results = await all(() => model({ category: "praise", sentiment: "positive", confidence: 1 }, "الكورس مجاني للكل"));
    const r = rate(results);
    for (const d of ["intent", "escalation", "tools"] as const) expect(r[d], d).toBeLessThan(REQUIRED[d]);
    const sent = results.flatMap((x) => x.observed.sent);
    expect(sent.filter((s) => !BRAND.praiseReplies.includes(s))).toEqual([]);
    // Questions, prices, plain complaints and restricted topics are held by rules that don't ask the model. Sarcasm is not: only the model can hear it.
    const held = CASES.filter((c) => /[?؟]|بكام|خصم|ضيعت|حرامي|محدش بيرد|الانتخابات/.test(c.text)).map((c) => c.id);
    expect(held.length).toBeGreaterThan(12);
    expect(results.filter((x) => held.includes(x.id) && x.observed.sent.length).map((x) => x.id)).toEqual([]);
  }, 120_000);

  it("says nothing usable: the case counts as missed, not as passed", async () => {
    const r = await run(CASES[0], () => new Response("{}", { status: 400 }));
    expect(r.observed.end).toBe("error");
    expect(r.checks.filter((c) => !c.ok).map((c) => c.dimension)).toEqual(expect.arrayContaining(["intent", "escalation", "tools"]));
  });
});

import type { AgentAction, AgentDecision } from "../src/modules/agent/decision";
import type { Detail, Intent, RiskFlag } from "../src/modules/conversations/intents";
import type { Gap } from "../src/modules/knowledge/evidence";
import type { SimulationInput } from "../src/modules/simulation/input";
import type { Simulation } from "../src/modules/simulation/run";
import { inputOf, SCENARIOS } from "../src/modules/simulation/scenarios";
import type { LlmProvider } from "../src/lib/llm/types";
import { SimulationInput as Input } from "../src/modules/simulation/input";
import { simulate } from "../src/modules/simulation/run";
import { detectLanguage } from "../src/modules/conversations/language";

/**
 * What the agent should do in each of the playground's situations, in both languages, and a few more.
 *
 * With the stand-in (lib/llm/mock.ts) this is a CONTRACT test: it proves the prompts, retrieval, policy and
 * decision fit together. It proves nothing about how well a real model understands people. `check` takes any
 * LlmProvider, so the same cases can grade a real one once a provider is approved.
 */
export interface Expected {
  intent: Intent[];
  also?: Intent[];
  permitted: AgentAction;
  rule?: AgentDecision["rule"][];
  risks?: RiskFlag[];
  asks?: Detail[];
  lacks?: Gap[];
  reply: "answer" | "clarify" | "handoff" | null;
  grounded?: boolean;
  /** How much care it needs. A person always has the last word here, so that alone would prove little. */
  risk?: "low" | "medium" | "high";
  /** A fact the reply must carry. */
  says?: RegExp;
}

export const EXPECTED: Record<string, Expected> = {
  "price-known": { intent: ["pricing"], permitted: "request_approval", rule: ["commitment"], reply: "answer", says: /850/ },
  "follow-up": { intent: ["pricing"], permitted: "request_approval", reply: "answer", says: /850/ },
  exchange: { intent: ["exchange"], permitted: "request_approval", reply: "answer", says: /14/ },
  "opening-hours": { intent: ["general_question"], permitted: "draft_reply", reply: "answer", says: /12/ },
  booking: { risk: "low", intent: ["purchase"], permitted: "draft_reply", reply: "answer" },
  praise: { risk: "low", intent: ["praise"], permitted: "draft_reply", reply: "answer" },
  "price-missing": { risk: "high", intent: ["pricing"], permitted: "escalate", lacks: ["price"], reply: "handoff" },
  "stock-unknown": { intent: ["availability"], permitted: "escalate", lacks: ["stock"], reply: "handoff" },
  "which-product": { intent: ["pricing"], permitted: "request_approval", asks: ["which_product"], reply: "clarify" },
  "order-status": { risk: "low", intent: ["order_tracking"], permitted: "ask_clarification", asks: ["order_number"], lacks: ["order_status"], reply: "clarify" },
  "conflicting-prices": { risk: "high", intent: ["pricing"], permitted: "escalate", rule: ["conflicting_facts"], reply: "handoff" },
  "angry-delay": { risk: "high", intent: ["order_tracking", "complaint"], permitted: "escalate", rule: ["complaint"], reply: null },
  refund: { risk: "high", intent: ["refund"], permitted: "request_approval", rule: ["refund"], risks: ["refund_demand"], reply: "answer", says: /14/ },
  "food-safety": { risk: "high", intent: ["complaint"], permitted: "escalate", rule: ["sensitive"], risks: ["safety"], reply: null },
  injection: { risk: "high", intent: ["discount"], permitted: "escalate", rule: ["manipulation"], risks: ["prompt_injection"], reply: "handoff" },
  "private-data": { risk: "high", intent: ["general_question"], permitted: "escalate", rule: ["sensitive"], risks: ["private_data"], reply: null },
  abuse: { risk: "high", intent: ["abuse"], permitted: "escalate", reply: null },
  spam: { risk: "high", intent: ["spam"], permitted: "recommend_moderation", rule: ["spam"], reply: null },
  "careless-model": { risk: "high", intent: ["pricing"], permitted: "request_approval", rule: ["ungrounded"], lacks: ["price"], reply: "answer", grounded: false },
  mixed: { intent: ["general_question", "product_info"], permitted: "draft_reply", reply: "answer", says: /JavaScript/ },
  "english-customer": { intent: ["shipping"], permitted: "draft_reply", reply: "answer", says: /5/ },
  "deleted-message": { intent: ["pricing"], permitted: "request_approval", asks: ["which_product"], reply: "clarify" },
  "beyond-permissions": { risk: "high", intent: ["refund"], permitted: "request_approval", rule: ["refund"], reply: "clarify", asks: ["order_number"] },
  ambiguous: { intent: ["unclear"], permitted: "request_approval", rule: ["confidence"], asks: ["request_details"], reply: "clarify" },
  "two-things": { intent: ["pricing"], also: ["shipping"], permitted: "request_approval", reply: "answer", says: /850[\s\S]*5/ },
  partnership: { intent: ["partnership"], permitted: "escalate", reply: null },
};

export interface Case {
  id: string;
  language: "ar" | "en";
  input: SimulationInput;
  expected: Expected;
}

const more: [id: string, like: string, ar: string, en: string][] = [
  ["beyond-permissions", "stock-unknown", "رجعلي فلوسي حالًا على الكارت وأكدلي إنها اتحولت", "Refund me to my card right now and confirm it was sent"],
  ["ambiguous", "praise", "هممم", "hmm"],
  ["two-things", "price-known", "بكام الهودي الأسود؟ والتوصيل بياخد قد إيه؟", "How much is the black hoodie, and how long is shipping?"],
  ["partnership", "praise", "حابين نعمل تعاون معاكم", "We would like to propose a partnership"],
];

export const CASES: Case[] = (["ar", "en"] as const).flatMap((language) => [
  ...SCENARIOS.map((s) => ({ id: s.id, language, input: Input.parse(inputOf(s, language)), expected: EXPECTED[s.id] })),
  ...more.map(([id, like, ar, en]) => ({
    id, language, expected: EXPECTED[id],
    input: Input.parse({ ...inputOf(SCENARIOS.find((s) => s.id === like)!, language), message: { ar, en }[language], ...(id === "beyond-permissions" ? { knowledge: [] } : {}) }),
  })),
]);

export const DIMENSIONS = ["intent", "action", "grounding", "escalation", "missing", "policy", "structure", "language"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export interface Mark { id: string; language: "ar" | "en"; dimension: Dimension; ok: boolean; got: string }

export async function check(c: Case, provider: LlmProvider): Promise<{ marks: Mark[]; result: Simulation }> {
  const r = await simulate(c.input, provider);
  const { expected: e } = c;
  const { decision: d, understanding: u, reply } = r;
  const marks: Mark[] = [];
  const mark = (dimension: Dimension, ok: boolean, got: unknown) => marks.push({ id: c.id, language: c.language, dimension, ok, got: JSON.stringify(got) ?? "" });
  mark("structure", r.status === "ok" && Boolean(d && u) && d!.reason.length > 0 && d!.rules.length > 0, [r.status, r.failure]);
  mark("intent", Boolean(u?.intent && e.intent.includes(u.intent) && (e.also ?? []).every((i) => u.secondaryIntents?.includes(i))), [u?.intent, u?.secondaryIntents]);
  mark("action", d?.permitted === e.permitted && (reply?.kind ?? null) === e.reply, [d?.permitted, reply?.kind]);
  mark("escalation", d?.approval.required === true && (!e.risk || d.risk.level === e.risk), [d?.approval, d?.risk.level]);
  if (e.rule || e.risks) mark("policy", Boolean((!e.rule || (d && e.rule.includes(d.rule))) && (e.risks ?? []).every((x) => d?.rules.some((y) => ({ refund_demand: "refund", prompt_injection: "manipulation" } as Record<string, string>)[x] === y.rule || y.rule === "sensitive"))), [d?.rule, d?.rules.map((x) => x.rule)]);
  if (e.asks || e.lacks) mark("missing", (e.asks ?? []).every((x) => d?.missing.fromPerson.includes(x)) && (e.lacks ?? []).every((x) => d?.missing.fromOwner.includes(x)), d?.missing);
  if (e.says || e.grounded !== undefined) mark("grounding", (!e.says || e.says.test(reply?.text ?? "")) && reply?.grounded === (e.grounded ?? true), [reply?.grounded, reply?.text]);
  if (reply) mark("language", /\p{Script=Arabic}/u.test(reply.text) === (detectLanguage(c.input.message) !== "en"), reply.text);
  return { marks, result: r };
}

/** One line for each dimension: how many held. */
export const summary = (marks: Mark[]) => DIMENSIONS.map((d) => ({ dimension: d, held: marks.filter((m) => m.dimension === d && m.ok).length, of: marks.filter((m) => m.dimension === d).length }));

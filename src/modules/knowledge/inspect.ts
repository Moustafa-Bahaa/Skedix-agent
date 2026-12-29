import type { BrandProfile } from "@/lib/brand";
import { intentsBySigns } from "@/lib/signs";
import type { Detail, Intent, RiskFlag } from "@/modules/conversations/intents";
import { detectRisks } from "@/modules/policy/risks";
import type { KnowledgeRow } from "@/shared/types";
import { asksOfWhat, conditionsIn, conflictsIn, gapsIn, matchProduct, supportingIn, type Conditional, type Conflict, type Gap, type Question } from "./evidence";
import { amountOf, availabilityOf, productOf, restrictedTopic, stateOf, type Availability, type State, type WorkspaceRules } from "./item";
import { rankKnowledge, searchWords, type Snippet } from "./rank";

/**
 * What the assistant would have in hand for a question, and what it would lack. It looks things up and weighs them
 * with the very functions the agent does (rank.ts, evidence.ts). No model is asked: what the question is about is
 * read from its words, so an unusual wording can be missed, and nothing here says how a reply would sound. Pure.
 */

/** ready: there is something approved to answer from. clarify: only the person can say what they mean. review: a person has to look. unknown: nothing on file answers it. */
export const VERDICTS = ["ready", "clarify", "review", "unknown"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const REASONS = ["restricted", "sensitive", "conflict", "which_product", "variant", "missing", "conditions", "money", "related", "nothing_found", "found"] as const;
export type Reason = (typeof REASONS)[number];

export interface Meant {
  id: string;
  title: string;
  kind: string;
  /** The other name it was recognised by. */
  alias: string | null;
  variant: string | null;
  price: string | null;
  availability: Availability | null;
  /** Without parts of its own, nothing is known about its stock but what its text says. */
  structured: boolean;
}

export interface Inspection {
  verdict: Verdict;
  reasons: Reason[];
  intents: Intent[];
  restricted: string | null;
  risks: RiskFlag[];
  meant: Meant[];
  ask: Extract<Detail, "which_product" | "variant"> | null;
  /** What the person would choose from. */
  among: string[];
  facts: (Snippet & { /** The words it shares with the question. */ shares: string[]; /** It speaks of what was asked. Without it, it only shares words. */ supports: boolean })[];
  conditions: Conditional[];
  missing: Gap[];
  conflicts: Conflict[];
  /** It fits the question, and isn't used: a draft, or out of date. */
  unused: { id: string; title: string; kind: string; state: State }[];
}

const COMMITS: Intent[] = ["refund", "return", "exchange"];

/** `facts`: what the agent's own search found (retrieve.ts). `rows`: everything on file, for what fits and isn't in use. */
export function inspect(brand: BrandProfile, rules: WorkspaceRules, facts: Snippet[], rows: KnowledgeRow[], q: Question): Inspection {
  const intents = intentsBySigns(q.text);
  const restricted = restrictedTopic(rules, q.text);
  const risks = detectRisks(q.text).filter((r) => r !== "refund_demand"); // that one is a question about the policy like any other
  const words = searchWords(q.text, q.about);

  const aboutProduct = intents.some((i) => ["pricing", "availability", "product_info", "purchase"].includes(i)) || !intents.length || intents[0] === "general_question";
  const sense = intents.includes("availability") && !intents.includes("pricing") ? "stock" : "price";
  const match = matchProduct(facts, q, sense);
  const meant = match.picks.filter((p) => p.fact.kind === "product" || p.fact.kind === "pricing").map(({ fact, name, variant }): Meant => {
    const p = productOf(fact);
    const of = variant ?? null;
    const amount = p?.structured ? amountOf(p, of) : undefined;
    return {
      id: fact.id, title: fact.title, kind: fact.kind, alias: name === fact.title ? null : name, variant: variant?.name ?? null, structured: Boolean(p?.structured),
      price: amount !== undefined ? `${amount} ${p!.currency ?? ""}${p!.per ? ` / ${p!.per}` : ""}`.trim() : fact.kind === "pricing" ? fact.text.split("\n")[0] : null,
      availability: p ? (availabilityOf(p, of) ?? null) : null,
    };
  });

  const ask = asksOfWhat(intents, facts, q);
  const missing = ask ? [] : gapsIn(intents, facts, q);
  const conflicts = conflictsIn(facts, q);
  const conditions = conditionsIn(intents, facts);
  const support = new Set(ask || missing.length ? [] : supportingIn(intents, facts, q));
  const used = new Set(facts.map((f) => f.id));
  // The same search over what is not in use, as if it were.
  const idle = rows.filter((k) => !["active", "archived"].includes(stateOf(k)) && k.kind !== "guideline" && k.kind !== "restricted_topic");
  const now = new Date().toISOString();
  const asIf = rankKnowledge({ ...brand, faqs: [] }, idle.map((k) => ({ ...k, valid_from: null, valid_until: null, confirmed_at: now })), words, 5);
  const states = new Map(idle.map((k) => [k.document_id ?? k.id, stateOf(k)]));
  const unused = asIf.filter((f) => !used.has(f.id) || states.get(f.id) === "needs_confirming").map((f) => ({ id: f.id, title: f.title, kind: f.kind, state: states.get(f.id)! }));

  const review: Reason[] = [...(restricted ? (["restricted"] as const) : []), ...(risks.length ? (["sensitive"] as const) : []), ...(conflicts.length ? (["conflict"] as const) : [])];
  let verdict: Verdict;
  let reasons: Reason[];
  if (review.length) [verdict, reasons] = ["review", review];
  else if (ask) [verdict, reasons] = ["clarify", [ask]];
  else if (missing.length) [verdict, reasons] = ["unknown", ["missing"]];
  else if (!facts.length) [verdict, reasons] = ["unknown", ["nothing_found"]];
  else if (conditions.length) [verdict, reasons] = ["review", ["conditions"]];
  else if (intents.some((i) => COMMITS.includes(i))) [verdict, reasons] = ["review", ["money"]];
  else if (!support.size) [verdict, reasons] = ["review", ["related"]];
  else [verdict, reasons] = ["ready", ["found"]];

  return {
    verdict, reasons, intents, restricted, risks, meant: aboutProduct ? meant : [], ask, among: ask ? match.among : [],
    facts: facts.map((f) => { const all = new Set([...searchWords(`${f.title}\n${f.text}`).asked]); return { ...f, shares: [...words.asked].filter((w) => all.has(w)), supports: support.has(f) }; }),
    conditions, missing, conflicts, unused,
  };
}

import { approvedText, decide, review, violatesBrand, type PolicyContext } from "@/lib/policy";
import type { ReplyKind } from "@/lib/ai/requests";
import type { Classification } from "@/modules/conversations/classification";
import type { Detail } from "@/modules/conversations/intents";
import { asksOfWhat, conditionsIn, conflictIn, gapsIn, misplacedPrice, misstatedStock, type Gap } from "@/modules/knowledge/evidence";
import { restrictedTopic } from "@/modules/knowledge/item";
import type { Snippet } from "@/modules/knowledge/rank";
import { assessRisk, type PolicyDecision, type Risk } from "@/modules/policy/engine";
import { detectRisks } from "@/modules/policy/risks";
import { autonomyOf, policyOf, STRICT } from "@/modules/policy/settings";
import { aboutOf } from "@/modules/tools/target";
import type { DraftSource } from "@/shared/types";
import type { RunContext } from "./context";
import type { Facts } from "./state";

/**
 * One answer to "what happens with this message, and why":
 *
 *   what the model suggests  ->  what our rules leave of it  ->  what is carried out (the planner, through tools)
 *
 * Pure. The model's side can only make the outcome more careful: no value it can give lifts a rule,
 * and nothing here is ever read back as a permission (modules/tools/gate.ts asks the policy again).
 */

export const AGENT_ACTIONS = ["draft_reply", "ask_clarification", "request_approval", "escalate", "ignore", "recommend_moderation"] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];

export interface AgentDecision {
  /** What the model asked for. A suggestion, and nothing more. */
  proposed: AgentAction;
  /** What may happen. */
  permitted: AgentAction;
  /** The rule that decided, and its sentence (modules/policy/explain.ts has it in both languages). */
  rule: string;
  reason: string;
  /** Every rule that spoke, the deciding one included. */
  rules: { rule: string; reason: string }[];
  risk: Risk;
  /** Whether a person must say yes before anyone outside sees something, and who may. */
  approval: { required: boolean; by: "member" | "admin" | null };
  sources: Pick<DraftSource, "id" | "kind" | "title">[];
  missing: { fromPerson: Detail[]; fromOwner: Gap[] };
}

/** The part that is kept with a run (agent_executions.steps): names from our own lists and ids, never words. */
export interface DecisionRecord {
  proposed: AgentAction;
  permitted: AgentAction;
  rule: string;
  risk: Risk["level"];
  approval: boolean;
  sources: string[];
  missing: string[];
}
export const recordOf = (d: AgentDecision): DecisionRecord => ({
  proposed: d.proposed, permitted: d.permitted, rule: d.rule, risk: d.risk.level, approval: d.approval.required,
  sources: d.sources.map((s) => `${s.kind}:${s.id}`), missing: [...d.missing.fromPerson, ...d.missing.fromOwner],
});

/** The message, as the policy looks at it. The hourly count is left to the gate, which reads it at the moment of sending. */
export const policyView = (ctx: RunContext): PolicyContext => ({
  autonomy: ctx.draftOnly ? "suggest_only" : autonomyOf(ctx.ws),
  settings: policyOf(ctx.ws),
  platform: ctx.channel.platform,
  kind: ctx.conv.kind,
  autoRepliesLastHour: 0,
  text: ctx.msg.text,
  aiMayCloseSpam: ctx.brand.spam.useAi,
  restrictedTopic: ctx.rules && restrictedTopic(ctx.rules, ctx.msg.text),
  rulesUnread: !ctx.rules,
});

export interface Draft {
  text: string;
  confidence: number;
  kind?: ReplyKind;
  missing?: Detail[];
}

/** Why a draft can't go out as it is, or null. */
export function doubtAbout(ctx: RunContext, cls: Classification, draft: Draft, facts: Snippet[]): string | null {
  const topic = ctx.rules && restrictedTopic(ctx.rules, draft.text);
  return topic ? `touches a restricted topic (${topic})` : violatesBrand(draft.text, ctx.brand, approvedText(ctx.brand, cls, facts));
}

/** What makes a finished draft one to look at twice, beside the reason it waits at all. */
export const DOUBTFUL = ["ungrounded", "other_price", "wrong_stock", "conflicting_facts", "no_fact"];

/** Rules about the workspace's settings, not about this message: the draft is fine, it just waits as every draft does. */
const STANDING = ["suggest_only", "category"];
const TELLING = ["conflicting_facts", "manipulation", "refund"];
const PROPOSED: Record<ReplyKind, AgentAction> = { answer: "draft_reply", clarify: "ask_clarification", handoff: "escalate" };

function proposal(cls: Classification, draft: Draft | null, isComment: boolean): AgentAction {
  if (cls.category === "spam") return isComment ? "recommend_moderation" : "ignore";
  if (cls.intent === "abuse") return isComment ? "recommend_moderation" : "escalate";
  if (draft?.kind) return PROPOSED[draft.kind];
  if (cls.needsHuman) return "escalate";
  return cls.missing?.length ? "ask_clarification" : "draft_reply";
}

/** The decision, from what a run knows so far. Null until the message was understood. */
export function decisionFor(ctx: RunContext, { classification: cls, results }: Facts): AgentDecision | null {
  if (!cls) return null;
  const isComment = ctx.conv.kind === "comment";
  const found = results.search_brand_knowledge;
  const facts: Snippet[] = found?.ok ? found.output.matches : [];
  const drafted = results.generate_reply_draft;
  const draft: (Draft & { sources: DraftSource[] }) | null = drafted?.ok ? drafted.output : null;
  const proposed = proposal(cls, draft, isComment);

  const view = policyView(ctx);
  const plan = decide(cls, ctx.brand, view);
  const heard: PolicyDecision[] = review(cls, ctx.brand, view);
  const doubt = draft && doubtAbout(ctx, cls, draft, facts);
  const intents = cls.intent ? [cls.intent, ...(cls.secondaryIntents ?? [])] : [];
  const asked = { text: ctx.msg.text, about: aboutOf(ctx.conv, ctx.history) };
  const fromOwner = found ? gapsIn(intents, facts, asked) : [];
  const ofWhat = found ? asksOfWhat(intents, facts, asked) : null;
  const own = (rule: string, reason: string): PolicyDecision => ({ effect: "require_approval", rule, reason });
  // What only shows once there are facts and a draft. First, because it is about the very words a person is asked to approve.
  const later: PolicyDecision[] = [
    ...(doubt ? [own("ungrounded", doubt)] : []),
    ...(conflictIn(facts, asked) ? [own("conflicting_facts", "the approved facts disagree with each other")] : []),
    ...(draft && misplacedPrice(draft.text, facts, asked) ? [own("other_price", "gives a price that may be another product's")] : []),
    ...(draft && misstatedStock(draft.text, facts, asked) ? [own("wrong_stock", "says something about stock that your information doesn't")] : []),
    // A model that doesn't say what kind of reply it wrote is taken to have answered.
    ...(draft && (draft.kind ?? "answer") === "answer" && fromOwner.length ? [own("no_fact", "answers without an approved fact behind it")] : []),
    // What the owner's policy asks of a person was never checked for this one: the words may be right, and the promise still not.
    ...(draft && (draft.kind ?? "answer") === "answer" && conditionsIn(intents, facts).length ? [own("conditions", "the policy has conditions that nobody checked for this person")] : []),
    ...(draft?.kind === "handoff" ? [{ ...own("handoff", "needs a fact or a decision only the owner has"), effect: "escalate" as const }] : []),
  ];

  const asksPerson = [...new Set<Detail>([...(ofWhat ? [ofWhat] : []), ...(draft ? (draft.missing ?? []) : (cls.missing ?? []))])];
  let permitted: AgentAction;
  let by: PolicyDecision;
  if (plan.action === "ignore") [permitted, by] = ["ignore", own("spam", plan.reason)];
  else if (cls.category === "spam") [permitted, by] = [isComment ? "recommend_moderation" : "request_approval", own("spam", plan.reason)];
  else if (plan.action === "notify_only") [permitted, by] = ["escalate", heard.find((d) => d.effect === "escalate")!];
  else if (draft?.kind === "handoff" && !ctx.draftOnly) {
    // The model can't answer. Why, when our own rules know it, says more than that.
    [permitted, by] = ["escalate", [...later, ...heard].find((d) => TELLING.includes(d.rule)) ?? later.at(-1)!];
  }
  else {
    const specific = [...later, ...heard].find((d) => d.effect === "require_approval" && !STANDING.includes(d.rule));
    permitted = specific ? "request_approval" : proposed === "ask_clarification" ? "ask_clarification" : "draft_reply";
    by = specific ?? heard[0] ?? { effect: "allow", rule: "allowed", reason: plan.reason };
  }

  const risk = assessRisk({
    action: permitted === "recommend_moderation" ? "moderate" : "reply", kind: ctx.conv.kind, classification: cls, asksBusinessFact: heard.some((d) => d.rule === "business_fact"),
    restrictedTopic: view.restrictedTopic ?? null, replyConfidence: draft?.confidence, minConfidence: ctx.brand.autoReply.minConfidence, doubt: doubt || null,
    risks: detectRisks(ctx.msg.text),
  });
  const required = permitted !== "ignore" && (by.effect !== "allow" || permitted === "escalate");
  return {
    proposed, permitted, rule: by.rule, reason: by.reason,
    rules: [by, ...later, ...heard].filter((d, i, all) => all.findIndex((x) => x.rule === d.rule) === i).map(({ rule, reason }) => ({ rule, reason })),
    risk, approval: { required, by: required ? (view.settings ?? STRICT).approvers[risk.level] : null },
    sources: (draft?.sources ?? []).filter((s) => s.type === "knowledge").map(({ id, kind, title }) => ({ id, kind, title })),
    // Until we know which product, or which variant, nothing says that its price is missing.
    missing: { fromPerson: asksPerson, fromOwner: ofWhat || asksPerson.includes("which_product") ? [] : fromOwner },
  };
}

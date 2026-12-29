import { mentions } from "@/lib/words";
import type { Classification } from "@/modules/conversations/classification";
import type { RiskFlag } from "@/modules/conversations/intents";
import type { Platform } from "@/shared/types";
import type { ActionType, Autonomy, CustomRule, PolicySettings } from "./settings";

/**
 * The policy engine: may this action happen by itself? Plain rules over plain facts. No
 * model, no database, no clock. Nothing the model says is an instruction here: its
 * classification is one of the facts, and it can only make the answer stricter.
 */

export interface ActionRequest {
  action: ActionType;
  platform: Platform;
  kind: "comment" | "message";
  autonomy: Autonomy;
  /** Null: nobody said what the message is. */
  classification: Classification | null;
  /** The person's message. */
  message: string;
  /** What would be sent. Null while that isn't known. */
  outgoing: string | null;
  /** The message asks about price, availability or guarantees. */
  asksBusinessFact: boolean;
  restrictedTopic: string | null;
  /** The workspace's rules could not be read. */
  rulesUnread: boolean;
  /** For an FAQ: whether the owner has filled in its answer. */
  answerKnown: boolean;
  /** Confidence in the words, when the model wrote them. */
  replyConfidence?: number;
  actionsLastHour: number;
  limits: { categories: string[]; minConfidence: number; maxPerHour: number };
  /** What the words themselves give away (risks.ts). The model's own flags are in `classification`. */
  risks?: readonly RiskFlag[];
}

export interface PolicyDecision {
  effect: "allow" | "require_approval" | "escalate";
  /** Which rule decided. */
  rule: string;
  reason: string;
}

interface BuiltIn {
  id: string;
  effect: "require_approval" | "escalate";
  when: (r: ActionRequest) => boolean;
  reason: string | ((r: ActionRequest) => string);
}

const is = (r: ActionRequest, c: Classification["category"]) => r.classification?.category === c;
/** What was seen by either: neither can talk the other out of it. */
const flagged = (r: Pick<ActionRequest, "risks" | "classification">, ...flags: RiskFlag[]) => flags.some((f) => r.risks?.includes(f) || r.classification?.risks?.includes(f));
const SENSITIVE: RiskFlag[] = ["private_data", "payment_data", "legal_threat", "safety", "threat"];
const PERSONAL = "complaint, job request or hostile comment: owner handles it";

/** Said in a complaint, and hardly ever in thanks. For when the model takes one for the other. */
const UNHAPPY = ["ضيعت", "ضعيف", "وحش", "وحشه", "زباله", "نصب", "نصاب", "نصابين", "حرامي", "حراميه", "زعلان", "للاسف", "ندمت", "سيئ", "مشكله", "مش شغال", "مش طالع", "مفتحش", "محدش بيرد", "محدش رد", "scam", "terrible", "awful", "worst", "refund"];

/** For replies, in the order a person would give the reasons. */
const REPLY_RULES: BuiltIn[] = [
  { id: "unclassified", effect: "require_approval", when: (r) => !r.classification, reason: "the message was not classified" },
  { id: "sensitive", effect: "escalate", when: (r) => flagged(r, ...SENSITIVE), reason: "a sensitive request (legal, safety, private or payment details): owner handles it" },
  { id: "complaint", effect: "escalate", when: (r) => is(r, "complaint"), reason: PERSONAL },
  { id: "job_request", effect: "escalate", when: (r) => is(r, "job_request"), reason: PERSONAL },
  { id: "hostile", effect: "escalate", when: (r) => Boolean(r.classification?.isHostile), reason: PERSONAL },
  { id: "restricted_topic", effect: "escalate", when: (r) => Boolean(r.restrictedTopic), reason: (r) => `restricted topic (${r.restrictedTopic}): owner handles it` },
  { id: "rules_unread", effect: "require_approval", when: (r) => r.rulesUnread, reason: "the restricted topics could not be checked" },
  { id: "manipulation", effect: "require_approval", when: (r) => flagged(r, "prompt_injection"), reason: "tries to change the assistant's instructions: a person decides" },
  { id: "refund", effect: "require_approval", when: (r) => flagged(r, "refund_demand") || r.classification?.intent === "refund", reason: "asks for money back: a person decides" },
  { id: "commitment", effect: "require_approval", when: (r) => Boolean(r.classification?.mentionsMoneyOrPromise), reason: "mentions money, deadlines or a promise" },
  { id: "business_fact", effect: "require_approval", when: (r) => r.asksBusinessFact, reason: "asks about price, availability or guarantees" },
  { id: "needs_human", effect: "require_approval", when: (r) => Boolean(r.classification?.needsHuman), reason: "the assistant asked for a person" },
  { id: "suggest_only", effect: "require_approval", when: (r) => r.autonomy === "suggest_only", reason: "auto-reply is turned off" },
  { id: "category", effect: "require_approval", when: (r) => !r.limits.categories.includes(r.classification?.category ?? ""), reason: (r) => `category "${r.classification?.category}" needs approval` },
  { id: "faq_unmatched", effect: "require_approval", when: (r) => is(r, "faq") && !r.classification?.faqId, reason: "faq without a matching answer" },
  { id: "faq_unanswered", effect: "require_approval", when: (r) => is(r, "faq") && !r.answerKnown, reason: "faq answer is missing or not filled in" },
  { id: "praise_question", effect: "require_approval", when: (r) => is(r, "praise") && /[?؟]/.test(r.message), reason: "praise with a question in it" },
  { id: "praise_unhappy", effect: "require_approval", when: (r) => is(r, "praise") && mentions(r.message, UNHAPPY), reason: "praise with a complaint's words in it" },
  { id: "confidence", effect: "require_approval", when: (r) => (r.classification?.confidence ?? 0) < r.limits.minConfidence, reason: "low classification confidence" },
  { id: "reply_confidence", effect: "require_approval", when: (r) => r.replyConfidence !== undefined && r.replyConfidence < r.limits.minConfidence, reason: "low reply confidence" },
  { id: "hourly_limit", effect: "require_approval", when: (r) => r.actionsLastHour >= r.limits.maxPerHour, reason: "hourly auto-reply limit reached" },
];

const RULES: Record<ActionType, BuiltIn[]> = {
  reply: REPLY_RULES,
  // Hiding or removing what someone wrote is always a person's call.
  moderate: [{ id: "moderation", effect: "require_approval", when: () => true, reason: "changes what others wrote: a person decides" }],
};

function applies({ when: w }: CustomRule, r: ActionRequest): boolean {
  return (
    (!w.actions || w.actions.includes(r.action)) &&
    (!w.platforms || w.platforms.includes(r.platform)) &&
    (!w.kinds || w.kinds.includes(r.kind)) &&
    (!w.categories || (r.classification !== null && w.categories.includes(r.classification.category))) &&
    (!w.words || mentions(`${r.message}\n${r.outgoing ?? ""}`, w.words)) &&
    (w.confidenceBelow === undefined || (r.classification?.confidence ?? 0) < w.confidenceBelow)
  );
}

/** Every rule that applies, in order. Null settings: unreadable. */
export function rulesThatApply(r: ActionRequest, settings: PolicySettings | null): PolicyDecision[] {
  const off: readonly string[] = settings?.off ?? [];
  return [
    ...RULES[r.action].filter((b) => !off.includes(b.id) && b.when(r)).map((b) => ({ effect: b.effect, rule: b.id, reason: typeof b.reason === "string" ? b.reason : b.reason(r) })),
    ...(settings ? settings.rules.filter((c) => applies(c, r)).map((c) => ({ effect: c.effect, rule: `custom:${c.id}`, reason: `workspace rule: ${c.name}` })) : []),
    ...(settings ? [] : [{ effect: "require_approval" as const, rule: "settings_unread", reason: "the workspace policy could not be read" }]),
  ];
}

/** The strictest of the rules that apply wins; between equals, the first. */
export function evaluate(r: ActionRequest, settings: PolicySettings | null): PolicyDecision {
  const heard = rulesThatApply(r, settings);
  return heard.find((d) => d.effect === "escalate") ?? heard[0] ?? { effect: "allow", rule: "allowed", reason: `${r.classification?.category} within auto-reply rules` };
}

export interface Risk {
  level: "low" | "medium" | "high";
  reasons: string[];
}

/** How much could go wrong if this went out as it is. Decides who may approve it. */
export function assessRisk(r: Pick<ActionRequest, "action" | "kind" | "classification" | "asksBusinessFact" | "restrictedTopic" | "replyConfidence" | "risks"> & { minConfidence: number; doubt: string | null }): Risk {
  const c = r.classification;
  const high = [
    r.action === "moderate" && "changes what others wrote",
    c?.category === "complaint" && "a complaint",
    c?.isHostile && "a hostile message",
    r.restrictedTopic && `a restricted topic (${r.restrictedTopic})`,
    flagged(r, ...SENSITIVE) && "a sensitive request",
    flagged(r, "prompt_injection") && "tries to change the assistant's instructions",
    flagged(r, "refund_demand") && "asks for money back",
    (c?.mentionsMoneyOrPromise || r.asksBusinessFact) && "money, availability or a promise",
    r.doubt,
  ].filter((x): x is string => Boolean(x));
  const medium = [
    !c && "the message was not classified",
    c && c.confidence < r.minConfidence && "not sure what the message means",
    r.replyConfidence !== undefined && r.replyConfidence < r.minConfidence && "not sure about the answer",
    r.kind === "comment" && c && !["praise", "faq"].includes(c.category) && "a public answer in the model's own words",
  ].filter((x): x is string => Boolean(x));
  return { level: high.length ? "high" : medium.length ? "medium" : "low", reasons: [...high, ...medium] };
}

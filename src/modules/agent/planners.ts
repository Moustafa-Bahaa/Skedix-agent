import { approvedReplies, decide, verifiedAnswer } from "@/lib/policy";
import { publicName } from "@/lib/links";
import { faqSource } from "@/modules/knowledge/item";
import { pick, REASON } from "@/modules/conversations/rules";
import type { InputOf, ToolName } from "@/modules/tools/catalog";
import { replyToolFor } from "@/modules/tools/target";
import type { AgentTask, RunContext } from "./context";
import { decisionFor, DOUBTFUL, policyView, recordOf } from "./decision";
import type { Facts, Step } from "./state";

/**
 * The decision engine: given what is known so far, what comes next. Plain rules, no model
 * and no side effects. The model only says what a message is and words a draft; which step
 * follows is decided here, and whether an action may happen is checked again by the tool
 * engine (modules/tools), which doesn't rely on this file.
 */
export type Planner = (ctx: RunContext, facts: Facts) => Step;

const use = <N extends ToolName>(tool: N, input: InputOf<N>, why: string, o: { optional?: boolean } = {}): Step => ({ do: "use_tool", tool, input, why, ...o });

const HELD: readonly string[] = DOUBTFUL;

/** The owner's own answer is held as a draft: what it was then has to be known when it is sent. */
function faqBehind({ brand }: RunContext, cls: NonNullable<Facts["classification"]>) {
  const faq = cls.category === "faq" ? brand.faqs.find((f) => f.id === cls.faqId) : undefined;
  const answer = verifiedAnswer(brand, faq?.id ?? null);
  return faq && answer ? { sources: [faqSource(faq.id, faq.question, answer)] } : {};
}

const answerMessage: Planner = (ctx, facts) => {
  const { classification: cls, results } = facts;
  const { brand, msg, conv } = ctx;
  const done = (ending: Extract<Step, { do: "finish" }>["ending"], outcome: string, why: string): Step => {
    const decision = decisionFor(ctx, facts);
    return { do: "finish", ending, outcome, why, ...(decision ? { decision: recordOf(decision) } : {}) };
  };
  /** A person takes over: the inbox says so, then whoever linked a Telegram chat hears of it. */
  const handOver = (reason: string): Step => {
    if (!results.escalate_conversation?.ok) return use("escalate_conversation", { reason }, reason);
    // The inbox already shows it, so a message that doesn't arrive changes nothing.
    if (ctx.ws.telegram_chat_id && !results.send_telegram_notification) return use("send_telegram_notification", {}, "the owner should know now", { optional: true });
    return done("escalated", "notify_only", reason);
  };
  if (conv.kind === "comment" && conv.post_id && !conv.post_text && !results.read_post) return use("read_post", {}, "a comment is read with its post");
  if (!cls) return { do: "think", what: "classify", why: "what is this message?" };

  // Closed or handed over: nothing is drafted for spam and complaints.
  const plan = decide(cls, brand, policyView(ctx));
  if (results.mark_conversation_handled?.ok) return done("completed", "ignore", plan.reason);
  if (plan.action === "ignore") return use("mark_conversation_handled", { as: "ignored", reason: plan.reason }, plan.reason);
  if (plan.action === "notify_only") return handOver(plan.reason);

  if (results.request_approval?.ok) return done("awaiting_approval", "pending_approval", "a draft waits for the owner");

  let reason = plan.reason;
  if (plan.action === "auto_reply") {
    // The model chooses the category; the words that go out by themselves are the owner's.
    const reply = replyToolFor(ctx.channel, conv);
    const sent = results[reply];
    if (!sent) {
      const texts = approvedReplies(brand, cls, publicName(msg.author_name ?? conv.contact_name));
      if (texts.length) return use(reply, { text: pick(texts) }, plan.reason);
      reason = "no approved words to answer with";
    } else if (!sent.ok) {
      const why = sent.error.message;
      if (sent.error.code === "approval_required" && sent.input) {
        return use("request_approval", { text: sent.input.text, model: "approved-text", confidence: 1, reason: `held: ${why}`, ...faqBehind(ctx, cls) }, why);
      }
      reason = why; // not by itself: a draft, then
    } else {
      switch (sent.output.status) {
        case "sent":
          return done("completed", "auto_replied", plan.reason);
        case "unknown":
          return done("uncertain", "unknown", "the platform's answer was lost");
        case "superseded":
          return done("yielded", "answered", "the owner got there first");
        case "gone":
          return use("mark_conversation_handled", { as: "ignored", reason: REASON.deletedOnPlatform }, REASON.deletedOnPlatform);
        case "held":
          return use("request_approval", { draftId: sent.output.draftId, reason: `held: ${sent.output.reason}` }, sent.output.reason);
      }
    }
  }

  // A draft can do without any of these, so none of them may stop it.
  const question = msg.text.trim().slice(0, 500).trim();
  if (question && !results.search_brand_knowledge) return use("search_brand_knowledge", { query: question }, "what does the owner say about this?", { optional: true });
  if (conv.contact_id && !results.get_customer) return use("get_customer", {}, "have we talked before?", { optional: true });
  if (!results.recall_memory) return use("recall_memory", {}, "is there anything to keep in mind?", { optional: true });

  const draft = results.generate_reply_draft;
  if (!draft?.ok) return use("generate_reply_draft", {}, reason);
  const decision = decisionFor(ctx, facts)!;
  if (decision.permitted === "escalate") return handOver(decision.reason);
  const { text, model, confidence, sources } = draft.output;
  return use("request_approval", { text, model, confidence, sources, reason: HELD.includes(decision.rule) ? `held: ${decision.reason}` : reason }, reason);
};

export const PLANNERS: Record<AgentTask["type"], Planner> = { answer_message: answerMessage };

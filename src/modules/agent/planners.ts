import { approvedReplies, decide, verifiedAnswer, violatesBrand } from "@/lib/policy";
import { publicName } from "@/lib/links";
import { pick, REASON } from "@/modules/conversations/rules";
import { restrictedTopic } from "@/modules/knowledge/item";
import type { InputOf, ToolName } from "@/modules/tools/catalog";
import type { Platform } from "@/shared/types";
import type { AgentTask, RunContext } from "./context";
import type { Facts, Step } from "./state";

/**
 * The decision engine: given what is known so far, what comes next. Plain rules, no model
 * and no side effects. The model only says what a message is and words a draft; which step
 * follows is decided here, and whether an action may happen is checked again by the tool
 * engine (modules/tools), which doesn't rely on this file.
 */
export type Planner = (ctx: RunContext, facts: Facts) => Step;

const use = <N extends ToolName>(tool: N, input: InputOf<N>, why: string, o: { optional?: boolean } = {}): Step => ({ do: "use_tool", tool, input, why, ...o });
const done = (ending: Extract<Step, { do: "finish" }>["ending"], outcome: string, why: string): Step => ({ do: "finish", ending, outcome, why });

const COMMENT_REPLY = { facebook: "reply_to_facebook_comment", instagram: "reply_to_instagram_comment" } as const satisfies Record<Platform, ToolName>;

const answerMessage: Planner = (ctx, { classification: cls, results }) => {
  const { brand, msg, conv, rules } = ctx;
  if (conv.kind === "comment" && conv.post_id && !conv.post_text && !results.read_post) return use("read_post", {}, "a comment is read with its post");
  if (!cls) return { do: "think", what: "classify", why: "what is this message?" };

  // Closed or handed over: nothing is drafted for spam and complaints.
  // The hourly count is left to the gate, which reads it at the moment of sending.
  const plan = decide(cls, brand, {
    autoReplyEnabled: ctx.ws.auto_reply_enabled && !ctx.draftOnly,
    autoRepliesLastHour: 0,
    text: msg.text,
    aiMayCloseSpam: brand.spam.useAi,
    restrictedTopic: rules && restrictedTopic(rules, msg.text),
    rulesUnread: !rules,
  });
  if (results.mark_conversation_handled?.ok) return done("completed", "ignore", plan.reason);
  if (plan.action === "ignore") return use("mark_conversation_handled", { as: "ignored", reason: plan.reason }, plan.reason);
  if (plan.action === "notify_only") {
    if (!results.escalate_conversation?.ok) return use("escalate_conversation", { reason: plan.reason }, plan.reason);
    // The inbox already shows it, so a message that doesn't arrive changes nothing.
    if (ctx.ws.telegram_chat_id && !results.send_telegram_notification) return use("send_telegram_notification", {}, "the owner should know now", { optional: true });
    return done("escalated", "notify_only", plan.reason);
  }

  if (results.request_approval?.ok) return done("awaiting_approval", "pending_approval", "a draft waits for the owner");

  let reason = plan.reason;
  if (plan.action === "auto_reply") {
    // The model chooses the category; the words that go out by themselves are the owner's.
    const reply = conv.kind === "message" ? "reply_to_private_message" : COMMENT_REPLY[ctx.channel.platform];
    const sent = results[reply];
    if (!sent) {
      const texts = approvedReplies(brand, cls, publicName(msg.author_name ?? conv.contact_name));
      if (texts.length) return use(reply, { text: pick(texts) }, plan.reason);
      reason = "no approved words to answer with";
    } else if (!sent.ok) {
      const why = sent.error.message;
      if (sent.error.code === "approval_required" && sent.input) {
        return use("request_approval", { text: sent.input.text, model: "approved-text", confidence: 1, reason: `held: ${why}` }, why);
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
  // Only what a person approved counts as known: never an earlier reply, and never a note.
  const facts = results.search_brand_knowledge?.ok ? results.search_brand_knowledge.output.matches.map((m) => `${m.title}\n${m.text}`) : [];
  const verified = [cls.category === "faq" ? (verifiedAnswer(brand, cls.faqId) ?? "") : "", ...facts].join("\n");
  const topic = rules && restrictedTopic(rules, draft.output.text);
  const doubt = topic ? `touches a restricted topic (${topic})` : violatesBrand(draft.output.text, brand, verified);
  return use("request_approval", { ...draft.output, reason: doubt ? `held: ${doubt}` : reason }, reason);
};

export const PLANNERS: Record<AgentTask["type"], Planner> = { answer_message: answerMessage };

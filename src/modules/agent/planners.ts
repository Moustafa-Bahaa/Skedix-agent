import { approvedReplies, decide, verifiedAnswer, violatesBrand } from "@/lib/policy";
import { publicName } from "@/lib/links";
import { pick, REASON } from "@/modules/conversations/rules";
import type { AgentTask, RunContext } from "./context";
import type { Facts, Step } from "./state";

/**
 * The decision engine: given what is known so far, what comes next. Plain rules, no model
 * and no side effects. The model only says what a message is and words a draft; which step
 * follows is decided here, and whether an action may happen is checked again at the gate
 * (authorize.ts), which doesn't rely on this file.
 */
export type Planner = (ctx: RunContext, facts: Facts) => Step;

const use = (tool: Extract<Step, { do: "use_tool" }>["tool"], input: Record<string, unknown>, why: string): Step => ({ do: "use_tool", tool, input, why });
const done = (ending: Extract<Step, { do: "finish" }>["ending"], outcome: string, why: string): Step => ({ do: "finish", ending, outcome, why });

const answerMessage: Planner = (ctx, facts) => {
  const { brand, msg } = ctx;
  if (facts.postText === undefined) return use("read_post", {}, "a comment is read with its post");
  const cls = facts.classification;
  if (!cls) return { do: "think", what: "classify", why: "what is this message?" };

  // Closed or handed over: nothing is drafted for spam and complaints.
  // The hourly count is left to the gate, which reads it at the moment of sending.
  const plan = decide(cls, brand, {
    autoReplyEnabled: ctx.ws.auto_reply_enabled && !ctx.draftOnly,
    autoRepliesLastHour: 0,
    text: msg.text,
    aiMayCloseSpam: brand.spam.useAi,
  });
  if (facts.closed) return done("completed", "ignore", plan.reason);
  if (facts.alerted) return done("escalated", "notify_only", plan.reason);
  if (plan.action === "ignore") return use("close_conversation", { reason: plan.reason }, plan.reason);
  if (plan.action === "notify_only") return use("alert_owner", { reason: plan.reason }, plan.reason);

  if (facts.approvalRequested) return done("awaiting_approval", "pending_approval", "a draft waits for the owner");

  let reason = plan.reason;
  if (plan.action === "auto_reply") {
    // The model chooses the category; the words that go out by themselves are the owner's.
    const sent = facts.send;
    if (!sent) {
      const texts = approvedReplies(brand, cls, publicName(msg.author_name ?? ctx.conv.contact_name));
      if (texts.length) return use("send_reply", { text: pick(texts) }, plan.reason);
      reason = "no approved words to answer with";
    } else {
      switch (sent.status) {
        case "sent":
          return done("completed", "auto_replied", plan.reason);
        case "unknown":
          return done("uncertain", "unknown", "the platform's answer was lost");
        case "superseded":
          return done("yielded", "answered", "the owner got there first");
        case "gone":
          return use("close_conversation", { reason: REASON.deletedOnPlatform }, REASON.deletedOnPlatform);
        case "held":
          return use("request_approval", { draftId: sent.draftId, reason: `held: ${sent.reason}` }, sent.reason);
        case "denied":
          if (sent.because === "text") {
            return use("request_approval", { text: sent.text, model: "approved-text", confidence: 1, reason: `held: ${sent.reason}` }, sent.reason);
          }
          reason = sent.reason; // not by itself: a draft, then
      }
    }
  }

  if (!facts.examples) return use("find_examples", {}, "drafts follow how the owner writes");
  if (!facts.draft) return { do: "think", what: "draft", why: reason };
  const verified = cls.category === "faq" ? (verifiedAnswer(brand, cls.faqId) ?? "") : "";
  const doubt = violatesBrand(facts.draft.text, brand, verified);
  return use("request_approval", { ...facts.draft, reason: doubt ? `held: ${doubt}` : reason }, reason);
};

export const PLANNERS: Record<AgentTask["type"], Planner> = { answer_message: answerMessage };

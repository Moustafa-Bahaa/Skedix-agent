import { z } from "zod";
import { insertDraft, listEditedReplies, updateConversation, updateDraft } from "@/lib/db";
import { autoKey, sendOnce } from "@/lib/outbound";
import { sendTelegram } from "@/lib/telegram";
import { CATEGORY_LABEL } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { isGone } from "@/shared/errors";
import { maySendReply, type Verdict } from "./authorize";
import type { RunContext } from "./context";
import type { Facts, ToolName } from "./state";

/**
 * Everything the agent can do besides thinking. The runtime runs nothing that is not listed
 * here. A tool gets its input checked, and its target (workspace, channel, conversation,
 * message) only from the run's context, so no input can point it at anything else.
 *
 * effect: read     -> looks something up
 *         internal -> changes our own inbox only (or tells the owner)
 *         external -> other people see it: must bring its own `authorize`
 */
interface ToolBase<I> {
  input: z.ZodType<I>;
  /** Does it, and returns what was learned, with a short safe note for the trace. */
  run(ctx: RunContext, input: I, facts: Facts): Promise<{ facts: Facts; detail: string }>;
}
export type Tool<I = unknown> = ToolBase<I> &
  (
    | { effect: "read" | "internal" }
    | {
        effect: "external";
        authorize(ctx: RunContext, input: I, facts: Facts, recorded: boolean): Promise<Verdict>;
        /** What a refusal means for the planner. */
        denied(input: I, v: Extract<Verdict, { allowed: false }>): Facts;
      }
  );

const tool = <I>(t: Tool<I>) => t as unknown as Tool;
const Nothing = z.strictObject({});
const Reason = z.string().min(1);

const Approval = z.union([
  z.strictObject({ draftId: z.string().min(1), reason: Reason }),
  z.strictObject({ text: z.string(), model: z.string(), confidence: z.number(), reason: Reason }),
]);

export const TOOLS: Record<ToolName, Tool> = {
  /** The text of the post a comment is on. Best effort. */
  read_post: tool({
    effect: "read",
    input: Nothing,
    async run({ channel, conv }) {
      const postText = conv.post_id ? await platformOf(channel).postText(channel, conv.post_id) : null;
      if (postText) await updateConversation(conv.id, { post_text: postText });
      return { facts: { postText }, detail: postText ? "found" : "not available" };
    },
  }),

  /** Replies the owner edited before sending: how they really write. */
  find_examples: tool({
    effect: "read",
    input: Nothing,
    async run({ ws }) {
      const examples = (await listEditedReplies(ws.id)).map((r) => ({ draft: r.text, final: r.final_text }));
      return { facts: { examples }, detail: `${examples.length} found` };
    },
  }),

  /** Answers the person. Goes out through lib/outbound.ts, once, and only past the policy gate. */
  send_reply: tool({
    effect: "external",
    input: z.strictObject({ text: z.string().min(1).max(8000) }),
    authorize: (ctx, { text }, facts, recorded) => maySendReply(ctx, facts, text, recorded),
    denied: ({ text }, v) => ({ send: { status: "denied", because: v.because, text, reason: v.reason } }),
    async run({ ws, channel, conv, msg, ownerActed }, { text }) {
      const draft = await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "approved-text", confidence: 1 });
      const drop = () => updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
      try {
        const out = await sendOnce({
          ws, channel, conv, target: msg, kind: "auto_reply", key: autoKey(msg.id), text, draftId: draft.id,
          stillWanted: async () => !(await ownerActed()),
        });
        if (out.status === "sent" || out.status === "unknown") return { facts: { send: { status: out.status } }, detail: out.status };
        if (out.status === "superseded" || (await ownerActed())) {
          await drop();
          return { facts: { send: { status: "superseded" } }, detail: "superseded" };
        }
        return {
          facts: { send: { status: "held", draftId: draft.id, reason: "another reply is unsettled, or this was answered automatically before" } },
          detail: out.status,
        };
      } catch (err) {
        if (conv.kind !== "comment" || !isGone(err)) throw err;
        await drop();
        return { facts: { send: { status: "gone" } }, detail: "deleted on the platform" };
      }
    },
  }),

  /** Leaves a reply for the owner to approve, edit or drop. */
  request_approval: tool({
    effect: "internal",
    input: Approval,
    async run({ conv, msg }, input) {
      if ("text" in input) {
        await insertDraft({ conversation_id: conv.id, message_id: msg.id, text: input.text, model: input.model, confidence: input.confidence });
      }
      await updateConversation(conv.id, { status: "pending_approval", decision_reason: input.reason });
      return { facts: { approvalRequested: true }, detail: "draft waiting" };
    },
  }),

  /** Closes the conversation here; nothing changes on the platform. */
  close_conversation: tool({
    effect: "internal",
    input: z.strictObject({ reason: Reason }),
    async run({ conv }, { reason }) {
      await updateConversation(conv.id, { status: "ignored", decision_reason: reason });
      return { facts: { closed: true }, detail: "closed" };
    },
  }),

  /** Puts the conversation in front of the owner, and tells them on Telegram if they linked it. */
  alert_owner: tool({
    effect: "internal",
    input: z.strictObject({ reason: Reason }),
    async run({ ws, channel, conv, msg }, { reason }, facts) {
      await updateConversation(conv.id, { status: "needs_owner", decision_reason: reason });
      if (!ws.telegram_chat_id) return { facts: { alerted: true }, detail: "marked" };
      const text = [
        `${CATEGORY_LABEL[facts.classification?.category ?? ""] ?? "محتاج ردك"} من ${conv.contact_name ?? "حد"}`,
        conv.kind === "message" ? `رسالة خاصة على ${channel.name}` : `كومنت على ${channel.name}`,
        "",
        msg.text.slice(0, 700),
      ].join("\n");
      const told = await sendTelegram(ws.telegram_chat_id, text).then(() => true, (e) => (console.error("[telegram]", (e as Error).message), false));
      return { facts: { alerted: true }, detail: told ? "marked and told" : "marked, but the message was not delivered" };
    },
  }),
};

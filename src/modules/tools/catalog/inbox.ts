import { z } from "zod";
import { insertDraft, pendingDraft, updateConversation } from "@/lib/db";
import { sendTelegram, telegramReady } from "@/lib/telegram";
import { CATEGORY_LABEL, isReservedReason } from "@/modules/conversations/rules";
import { NotFoundError } from "@/shared/errors";
import { defineTool } from "../tool";
import { SourceSchema } from "./reading";

/** Tools that move a conversation in our own inbox, or tell the owner. Nothing changes on the platform. */

/** Kept in conversations.decision_reason, where some values mean "the owner did this" or "it is queued". */
const Reason = z.string().min(1).max(500).refine((r) => !isReservedReason(r), "this reason is reserved");

export const requestApproval = defineTool({
  name: "request_approval",
  description: "Leaves a reply in the inbox for the owner to approve, edit or drop.",
  input: z.union([
    z.strictObject({ draftId: z.string().min(1), reason: Reason }),
    z.strictObject({ text: z.string().max(20_000), model: z.string(), confidence: z.number(), sources: z.array(SourceSchema).max(100).optional(), reason: Reason }),
  ]),
  output: z.object({ draftId: z.string() }),
  permissions: ["reply:draft", "conversation:write"],
  risk: "medium",
  approval: "never",
  async run({ conv, msg }, input) {
    let draftId: string;
    if ("draftId" in input) {
      if ((await pendingDraft(conv.id))?.id !== input.draftId) throw new NotFoundError();
      draftId = input.draftId;
    } else {
      const { text, model, confidence, sources } = input;
      draftId = (await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model, confidence, ...(sources?.length ? { sources } : {}) })).id;
    }
    await updateConversation(conv.id, { status: "pending_approval", decision_reason: input.reason });
    return { output: { draftId }, detail: "draft waiting" };
  },
});

export const markHandled = defineTool({
  name: "mark_conversation_handled",
  description: "Closes the conversation in the inbox: done when nothing is left to do, ignored when it needs no answer.",
  input: z.strictObject({ as: z.enum(["done", "ignored"]), reason: Reason }),
  output: z.object({ status: z.enum(["done", "ignored"]) }),
  permissions: ["conversation:write"],
  risk: "medium",
  approval: "never",
  async run({ conv }, { as, reason }) {
    await updateConversation(conv.id, { status: as, decision_reason: reason });
    return { output: { status: as }, detail: as };
  },
});

export const escalate = defineTool({
  name: "escalate_conversation",
  description: "Puts the conversation in front of the owner, who answers it personally.",
  input: z.strictObject({ reason: Reason }),
  output: z.object({ status: z.literal("needs_owner") }),
  permissions: ["conversation:write"],
  risk: "medium",
  approval: "never",
  async run({ conv }, { reason }) {
    await updateConversation(conv.id, { status: "needs_owner", decision_reason: reason });
    return { output: { status: "needs_owner" as const }, detail: "with the owner" };
  },
});

export const notifyOwner = defineTool({
  name: "send_telegram_notification",
  description: "Tells the owner about this conversation on the Telegram chat they linked. It can't reach any other chat.",
  input: z.strictObject({}),
  output: z.object({ delivered: z.boolean() }),
  permissions: ["owner:notify"],
  risk: "medium",
  approval: "never",
  async run({ ws, channel, conv, msg, classification }) {
    if (!ws.telegram_chat_id || !telegramReady()) return { output: { delivered: false }, detail: "Telegram is not linked" };
    await sendTelegram(
      ws.telegram_chat_id,
      [
        `${CATEGORY_LABEL[classification?.category ?? ""] ?? "محتاج ردك"} من ${conv.contact_name ?? "حد"}`,
        conv.kind === "message" ? `رسالة خاصة على ${channel.name}` : `كومنت على ${channel.name}`,
        "",
        msg.text.slice(0, 700),
      ].join("\n"),
    );
    return { output: { delivered: true }, detail: "delivered" };
  },
});

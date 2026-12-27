import { z } from "zod";
import { pendingDraft, updateConversation } from "@/lib/db";
import { approvedText, violatesBrand } from "@/lib/policy";
import { sendTelegram, telegramReady } from "@/lib/telegram";
import { proposeReply, replyRisk } from "@/modules/approvals/requests";
import { CATEGORY_LABEL, isReservedReason } from "@/modules/conversations/rules";
import { restrictedTopic } from "@/modules/knowledge/item";
import { NotFoundError } from "@/shared/errors";
import type { DraftRow } from "@/shared/types";
import { defineTool } from "../tool";
import { SourceSchema } from "./reading";

/** Tools that move a conversation in our own inbox, or tell the owner. Nothing changes on the platform. */

/** Kept in conversations.decision_reason, where some values mean "the owner did this" or "it is queued". */
const Reason = z.string().min(1).max(500).refine((r) => !isReservedReason(r), "this reason is reserved");

const Written = z.strictObject({ text: z.string().max(20_000), model: z.string(), confidence: z.number(), sources: z.array(SourceSchema).max(100).optional(), reason: Reason });

export const requestApproval = defineTool({
  name: "request_approval",
  description: "Leaves a reply in the inbox for the owner to approve, edit or drop.",
  input: z.union([
    z.strictObject({ draftId: z.string().min(1), reason: Reason }),
    Written,
  ]),
  output: z.object({ draftId: z.string() }),
  permissions: ["reply:draft", "conversation:write"],
  risk: "medium",
  approval: "never",
  async run(scope, input) {
    const { conv, brand, classification, rules, recalled } = scope;
    let draft: DraftRow | undefined;
    if ("draftId" in input) {
      draft = (await pendingDraft(conv.id)) ?? undefined;
      if (draft?.id !== input.draftId) throw new NotFoundError();
    }
    const { text, model, confidence, sources } = draft ? { text: draft.text, model: draft.model ?? "", confidence: draft.confidence ?? 0, sources: undefined } : (input as z.infer<typeof Written>);
    const risk = replyRisk(scope, text, {
      classification, confidence,
      restrictedTopic: rules && restrictedTopic(rules, `${scope.msg.text}\n${text}`),
      doubt: violatesBrand(text, brand, model === "approved-text" ? text : approvedText(brand, classification, recalled.knowledge)),
    });
    const { draftId, approvalId } = await proposeReply(scope, { text, model, confidence, reason: input.reason, risk, sources, draft, runId: scope.runId });
    return { output: { draftId }, detail: approvalId ? `draft waiting, ${risk.level} risk, approval ${approvalId.slice(0, 8)}` : "draft waiting, but the request was not recorded" };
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

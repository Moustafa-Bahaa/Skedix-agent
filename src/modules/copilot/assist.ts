import { assistConversation } from "@/lib/ai/assist";
import { brandOf } from "@/lib/brand";
import { findConversation, findOwnChannel, lastInboundMessage, logAction } from "@/lib/db";
import { assertCurrent, captureForPerson, versioned } from "@/lib/message-work";
import { approvedText, violatesBrand } from "@/lib/policy";
import type { Classification } from "@/modules/conversations/classification";
import { restrictedTopic } from "@/modules/knowledge/item";
import { searchKnowledge, workspaceRules } from "@/modules/knowledge/retrieve";
import { conversationMemory } from "@/modules/memory/conversation";
import { customerMemory } from "@/modules/memory/customer";
import { listNotes } from "@/modules/memory/notes";
import { AppError, NotFoundError, PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { WorkspaceRow } from "@/shared/types";

export interface AssistResult {
  summary: string;
  wants: string;
  /** `doubt`: why the same words would not go out without a person. */
  replies: { label: string; text: string; doubt: string | null }[];
}

/**
 * The copilot's answer when a person asks for help with a conversation. It costs one model
 * call, so it only runs when asked. It writes nothing to the conversation: what the person
 * picks goes into the reply box, and leaves through the same door as anything they type.
 */
export async function assist(ws: WorkspaceRow, conversationId: string, actor: string): Promise<AssistResult> {
  const conv = await findConversation(ws.id, conversationId);
  const channel = conv && (await findOwnChannel(ws.id, conv.channel_id));
  if (!conv || !channel) throw new NotFoundError();
  if (channel.moved_at) throw new PageNotLiveError("page_moved");
  const last = await lastInboundMessage(conv.id);
  if (!last) throw new AppError(400, "مفيش رسالة نساعدك فيها", "nothing_to_answer");
  const read = versioned(conv) ? await captureForPerson(channel, conv, last) : null;
  const msg = read?.msg ?? last;
  const brand = brandOf(ws);
  const [history, knowledge, rules, customer, notes] = await Promise.all([
    read?.history ?? conversationMemory(conv, msg),
    searchKnowledge(ws.id, brand, msg.text.slice(0, 500), { about: conv.post_text }),
    workspaceRules(ws.id),
    customerMemory({ ws, channel, conv, msg }),
    listNotes(ws, 20),
  ]);
  if (read) await assertCurrent(read.work);
  const r = await assistConversation(
    brand,
    { platform: channel.platform, kind: conv.kind, text: msg.text, authorName: msg.author_name ?? conv.contact_name, postText: conv.post_text, history },
    { knowledge, guidelines: rules.guidelines.slice(0, 30), avoid: rules.restricted.map((t) => t.title), notes: notes.map((n) => n.text), earlier: customer.earlier },
  );
  await logAction(ws, "copilot_used", conv.id, { actor, model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens }).catch((e) => log.error("[audit]", e));
  if (read) await assertCurrent(read.work); // what it says may quote a message that is gone by now
  const verified = approvedText(brand, conv.classification as Classification | null, knowledge);
  return {
    summary: r.data.summary,
    wants: r.data.wants,
    replies: r.data.replies.filter((x) => x.text.trim()).map((x) => {
      const topic = restrictedTopic(rules, x.text);
      return { label: x.label, text: x.text.trim().slice(0, 2000), doubt: topic ? `touches a restricted topic (${topic})` : violatesBrand(x.text, brand, verified) };
    }),
  };
}

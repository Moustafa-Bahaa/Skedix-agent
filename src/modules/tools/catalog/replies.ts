import { z } from "zod";
import { approvedAnswer } from "@/lib/brand";
import { getDraft, updateDraft } from "@/lib/db";
import { insertDraft } from "@/lib/drafts";
import { publicName } from "@/lib/links";
import { StaleWorkError } from "@/lib/message-work";
import { autoKey, sendOnce } from "@/lib/outbound";
import { approvedReplies, violatesBrand } from "@/lib/policy";
import { faqSource } from "@/modules/knowledge/item";
import { sendDecidedReply } from "@/modules/approvals/deliver";
import { isGone } from "@/shared/errors";
import type { Platform } from "@/shared/types";
import type { ToolScope } from "../scope";
import { defineTool, type Done, type Verdict } from "../tool";

/**
 * Tools that answer a person where others can see it. One tool per place, one way of
 * sending: through lib/outbound.ts, once, and only past the policy gate.
 */

const Sent = z.discriminatedUnion("status", [
  /** unknown: it may have arrived. superseded: the owner got there first. gone: deleted on the platform. */
  z.object({ status: z.enum(["sent", "unknown", "superseded", "gone"]) }),
  /** Not sent: a draft waits instead. */
  z.object({ status: z.literal("held"), draftId: z.string(), reason: z.string() }),
]);

/** By itself, a reply may only use the owner's own words. `brand` is as it is right now. */
async function ownWords({ brand, classification, msg, conv }: ToolScope, { text }: { text: string }): Promise<Verdict> {
  if (!classification || !approvedReplies(brand, classification, publicName(msg.author_name ?? conv.contact_name)).includes(text)) {
    return { verdict: "ask", reason: "not one of the owner's approved replies" };
  }
  // The owner's own words, but with something in them a person should look at first.
  const doubt = violatesBrand(text, brand, text);
  return doubt ? { verdict: "ask", reason: doubt } : { verdict: "allow", reason: `${classification.category}, in the owner's words` };
}

function replyTool<const N extends string>(name: N, description: string, fits: (s: ToolScope) => boolean) {
  return defineTool({
    name,
    description: `${description} By itself only the owner's approved words go out, and only while automatic replies are on; anything else needs a person's approval.`,
    input: z.strictObject({ text: z.string().min(1).max(8000) }),
    output: Sent,
    permissions: ["reply:send"],
    risk: "high",
    approval: "unless_policy_allows",
    unfit: (s) => (fits(s) ? null : `this is a ${s.channel.platform} ${s.conv.kind}`),
    action: "reply",
    outgoing: ({ text }) => text,
    policy: ownWords,
    run: (s, { text }) => send(s, text),
  });
}

const comment = (platform: Platform) => (s: ToolScope) => s.conv.kind === "comment" && s.channel.platform === platform;

export const replyToFacebookComment = replyTool("reply_to_facebook_comment", "Answers a Facebook comment in public.", comment("facebook"));
export const replyToInstagramComment = replyTool("reply_to_instagram_comment", "Answers an Instagram comment in public.", comment("instagram"));
export const replyToPrivateMessage = replyTool("reply_to_private_message", "Answers a private message on Facebook or Instagram.", (s) => s.conv.kind === "message");

async function send(scope: ToolScope, text: string): Promise<Done<z.infer<typeof Sent>>> {
  const { ws, channel, conv, msg, work, ownerActed, approval, brand, classification } = scope;
  if (approval) {
    const out = await sendDecidedReply({ ws, channel, conv, target: msg, work }, text, approval.draftId ? await getDraft(approval.draftId) : null, { approval });
    if (out.status === "sent" || out.status === "already_sent") return { output: { status: "sent" }, detail: "sent" };
    if (out.status === "unknown") return { output: { status: "unknown" }, detail: "unknown", outcome: "unknown" };
    if (out.status !== "busy") return { output: { status: out.status }, detail: out.status, outcome: "not_done" };
    return { output: { status: "held", draftId: approval.draftId ?? "", reason: "another reply is on its way or unsettled" }, detail: "held: busy", outcome: "not_done" };
  }
  const faq = classification?.category === "faq" ? brand.faqs.find((f) => f.id === classification.faqId) : undefined;
  const answer = faq && approvedAnswer(faq);
  const draft = await insertDraft(conv, msg.id, { text, model: "approved-text", confidence: 1, ...(answer ? { sources: [faqSource(faq!.id, faq!.question, answer)] } : {}) }, work);
  const drop = () => updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  try {
    const out = await sendOnce({
      ws, channel, conv, target: msg, work, kind: "auto_reply", key: autoKey(msg.id), text, draftId: draft.id,
      stillWanted: async () => !(await ownerActed()),
    });
    if (out.status === "sent" || out.status === "unknown") return { output: { status: out.status }, detail: out.status, outcome: out.status === "sent" ? "done" : "unknown" };
    if (out.status === "superseded" || (await ownerActed())) {
      await drop();
      return { output: { status: "superseded" }, detail: "superseded", outcome: "not_done" };
    }
    return {
      output: { status: "held", draftId: draft.id, reason: "another reply is unsettled, or this was answered automatically before" },
      detail: `held: ${out.status}`,
      outcome: "not_done",
    };
  } catch (err) {
    if (err instanceof StaleWorkError) await drop();
    if (conv.kind !== "comment" || !isGone(err)) throw err;
    await drop();
    return { output: { status: "gone" }, detail: "deleted on the platform", outcome: "not_done" };
  }
}

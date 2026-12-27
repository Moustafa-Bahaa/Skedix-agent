import { brandOf } from "@/lib/brand";
import { countAutoRepliesSince, getWorkspace } from "@/lib/db";
import { publicName } from "@/lib/links";
import { approvedReplies, decide, violatesBrand } from "@/lib/policy";
import type { RunContext } from "./context";
import type { Facts } from "./state";

export type Verdict = { allowed: true } | { allowed: false; because: "text" | "policy"; reason: string };

/**
 * The gate in front of every automatic reply. It starts from the message, the settings as
 * they are right now, and the owner's own words, not from what the planner concluded: a
 * mistake there, or anything the model says, can't get a reply out.
 */
export async function maySendReply(ctx: RunContext, facts: Facts, text: string, recorded: boolean): Promise<Verdict> {
  const no = (because: "text" | "policy", reason: string): Verdict => ({ allowed: false, because, reason });
  if (!recorded) return no("policy", "this run could not be recorded, so nothing is sent by itself");
  if (ctx.draftOnly) return no("policy", "only a draft was asked for");
  const cls = facts.classification;
  if (!cls) return no("policy", "the message was not classified");
  // The owner may have switched automatic replies off, or changed an answer, since the run began.
  const ws = await getWorkspace(ctx.ws.id);
  if (!ws) return no("policy", "the workspace is gone");
  const brand = brandOf(ws);
  const decision = decide(cls, brand, {
    autoReplyEnabled: ws.auto_reply_enabled && ctx.ws.auto_reply_enabled,
    autoRepliesLastHour: await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString()),
    text: ctx.msg.text,
    aiMayCloseSpam: brand.spam.useAi,
  });
  if (decision.action !== "auto_reply") return no("policy", decision.reason);
  if (!approvedReplies(brand, cls, publicName(ctx.msg.author_name ?? ctx.conv.contact_name)).includes(text)) {
    return no("policy", "not one of the owner's approved replies");
  }
  const blocked = violatesBrand(text, brand, text);
  return blocked ? no("text", blocked) : { allowed: true };
}

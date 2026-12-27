import { brandOf } from "@/lib/brand";
import { countAutoRepliesSince, getWorkspace } from "@/lib/db";
import { publicName } from "@/lib/links";
import { approvedReplies, decide, violatesBrand } from "@/lib/policy";
import { restrictedTopic } from "@/modules/knowledge/item";
import { workspaceRules } from "@/modules/knowledge/retrieve";
import type { ToolScope } from "./scope";
import type { Verdict } from "./tool";

/**
 * The gate in front of every automatic reply. It starts from the message, the settings as
 * they are right now, and the owner's own words, not from what the caller concluded: a
 * mistake there, or anything the model says, can't get a reply out.
 */
export async function maySendReply(scope: ToolScope, text: string): Promise<Verdict> {
  const no = (reason: string): Verdict => ({ verdict: "deny", reason });
  if (scope.draftOnly) return no("only a draft was asked for");
  const cls = scope.classification;
  if (!cls) return no("the message was not classified");
  // The owner may have switched automatic replies off, or changed an answer, since the run began.
  const ws = await getWorkspace(scope.ws.id);
  if (!ws) return no("the workspace is gone");
  const brand = brandOf(ws);
  const rules = await workspaceRules(ws.id).catch((err) => (console.error("[policy] rules not read:", err), null));
  const decision = decide(cls, brand, {
    autoReplyEnabled: ws.auto_reply_enabled && scope.ws.auto_reply_enabled,
    autoRepliesLastHour: await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString()),
    text: scope.msg.text,
    aiMayCloseSpam: brand.spam.useAi,
    restrictedTopic: rules && restrictedTopic(rules, scope.msg.text),
    rulesUnread: !rules,
  });
  if (decision.action !== "auto_reply") return no(decision.reason);
  if (!approvedReplies(brand, cls, publicName(scope.msg.author_name ?? scope.conv.contact_name)).includes(text)) return no("not one of the owner's approved replies");
  // The owner's own words, but with something in them a person should look at first.
  const doubt = violatesBrand(text, brand, text);
  return doubt ? { verdict: "ask", reason: doubt } : { verdict: "allow" };
}

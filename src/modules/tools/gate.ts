import { brandOf } from "@/lib/brand";
import { countAutoRepliesSince, getWorkspace } from "@/lib/db";
import { actionRequest } from "@/lib/policy";
import { restrictedTopic } from "@/modules/knowledge/item";
import { workspaceRules } from "@/modules/knowledge/retrieve";
import { evaluate } from "@/modules/policy/engine";
import { autonomyOf, policyOf } from "@/modules/policy/settings";
import { log } from "@/shared/log";
import type { ToolScope } from "./scope";
import type { AnyTool, Verdict } from "./tool";

/**
 * The policy step of every tool call. What stays in our own inbox may happen; what people
 * outside can see is put to the policy engine, with the message, and the settings as they
 * are right now. It doesn't ask what the caller concluded: a mistake there, or anything the
 * model says, can't get an action through.
 */
export async function authorize(tool: AnyTool, scope: ToolScope, input: unknown): Promise<Verdict> {
  if (tool.risk !== "high") return tool.policy ? tool.policy(scope, input) : { verdict: "allow", reason: "stays inside" };
  if (scope.draftOnly) return { verdict: "deny", reason: "only a draft was asked for" };
  // The owner may have switched automatic replies off, or changed an answer, since the run began.
  const ws = await getWorkspace(scope.ws.id);
  if (!ws) return { verdict: "deny", reason: "the workspace is gone" };
  const brand = brandOf(ws);
  const rules = await workspaceRules(ws.id).catch((err) => (log.error("[policy] rules not read:", err), null));
  const outgoing = tool.outgoing?.(input) ?? null;
  const said = `${scope.msg.text}\n${outgoing ?? ""}`;
  const d = evaluate(
    actionRequest(scope.classification, brand, {
      action: tool.action, platform: scope.channel.platform, kind: scope.conv.kind, outgoing, text: scope.msg.text,
      autonomy: scope.ws.auto_reply_enabled ? autonomyOf(ws) : "suggest_only",
      autoRepliesLastHour: await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString()),
      restrictedTopic: rules && restrictedTopic(rules, said),
      rulesUnread: !rules,
    }),
    policyOf(ws),
  );
  if (d.effect !== "allow") return { verdict: "ask", reason: d.reason };
  return tool.policy ? tool.policy({ ...scope, ws, brand }, input) : { verdict: "allow", reason: d.reason };
}

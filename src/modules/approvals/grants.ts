import { createHash } from "node:crypto";
import { findApproval, moveApproval } from "@/lib/approval-store";
import { getWorkspace, memberRole } from "@/lib/db";
import { mayDecide } from "@/modules/policy/settings";
import type { ApprovalRow } from "@/shared/types";

/** What an approval is worth at the moment of acting. Used by the tool engine; knows no tool. */

export interface Target {
  ws: { id: string };
  channel: { id: string };
  conv: { id: string };
  msg: { id: string } | null;
}

/** The same value whatever order its fields come in. */
const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`
      : JSON.stringify(v ?? null);

/** Identifies one exact action: what, with which input, on which message of which conversation. One letter changed is another action. */
export const fingerprintOf = (t: Target, tool: string, input: unknown) =>
  createHash("sha256").update(canonical([1, t.ws.id, t.channel.id, t.conv.id, t.msg?.id ?? null, tool, input])).digest("hex");

export type Claim = { ok: true; approval: ApprovalRow } | { ok: false; reason: string };

/**
 * Uses up an approval, once. It must be for exactly this action, still good, and given by
 * someone who may still give it: they could have lost the role since.
 */
export async function claimApproval(id: string, target: Target, tool: string, input: unknown, executor: string | null = null): Promise<Claim> {
  const no = (reason: string): Claim => ({ ok: false, reason });
  const a = await findApproval(target.ws.id, id);
  if (!a) return no("there is no such approval");
  if (a.status !== "approved" || a.execution_started_at) return no(`the approval is ${a.execution_started_at && a.status === "approved" ? "already being carried out" : a.status}`);
  if (a.tool !== tool || a.fingerprint !== fingerprintOf(target, tool, input)) return no("the action is not the one that was approved");
  const ws = await getWorkspace(target.ws.id);
  if (!ws || !a.decided_by || !mayDecide(ws, await memberRole(ws.id, a.decided_by), a.risk)) return no("whoever approved it may no longer do that");
  const claimed = await moveApproval(target.ws.id, id, "approved", { execution_started_at: new Date().toISOString(), executed_by: executor }, { fresh: true });
  return claimed ? { ok: true, approval: claimed } : no("the approval has expired or was just used");
}

import { z } from "zod";
import { mentions } from "@/lib/words";
import { COMMENT_CATEGORIES } from "@/modules/conversations/rules";
import type { Role, WorkspaceRow } from "@/shared/types";

/** How a workspace wants its agent to behave (workspaces.policy). Pure. Edited through /api/policy. */

/**
 * suggest_only:    everything others can see waits for a person.
 * semi_autonomous: what the rules allow goes out by itself; the rest waits.
 * autonomous:      not available yet. Nothing in the code gives it.
 */
export const AUTONOMY = ["suggest_only", "semi_autonomous", "autonomous"] as const;
export type Autonomy = (typeof AUTONOMY)[number];
export const AVAILABLE_AUTONOMY = ["suggest_only", "semi_autonomous"] as const satisfies readonly Autonomy[];

/** What the agent does where people can see it. Every high risk tool is one of these. */
export const ACTION_TYPES = ["reply", "moderate"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** Built-in rules an owner may switch off. What is left still needs an allowed category and approved words. */
export const OPTIONAL_RULES = ["complaint", "job_request", "hostile", "commitment", "business_fact", "praise_question"] as const;

const line = (max: number) => z.string().trim().min(1).max(max);

/** An owner's own rule. It can only ask for more care, never for less. */
const Rule = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: line(100),
  /** All the conditions given must hold. */
  when: z
    .strictObject({
      actions: z.array(z.enum(ACTION_TYPES)).min(1).optional(),
      platforms: z.array(z.enum(["facebook", "instagram"])).min(1).optional(),
      kinds: z.array(z.enum(["comment", "message"])).min(1).optional(),
      categories: z.array(z.enum(COMMENT_CATEGORIES)).min(1).optional(),
      /** In the person's message or in what would be sent. */
      words: z.array(line(100).refine((w) => mentions(w, [w]), "needs letters or digits")).min(1).max(50).optional(),
      confidenceBelow: z.number().min(0).max(1).optional(),
    })
    .refine((w) => Object.values(w).some((v) => v !== undefined), "needs at least one condition"),
  effect: z.enum(["require_approval", "escalate"]),
});
export type CustomRule = z.infer<typeof Rule>;

const Approver = z.enum(["member", "admin"]);
export const PolicySettings = z.strictObject({
  /** Who may approve, by risk. "admin" means the owner or an admin. */
  approvers: z.strictObject({ low: Approver, medium: Approver, high: Approver }).default({ low: "member", medium: "member", high: "member" }),
  /** How long a request can be approved. */
  approvalHours: z.number().int().min(1).max(720).default(72),
  off: z.array(z.enum(OPTIONAL_RULES)).max(OPTIONAL_RULES.length).default([]),
  rules: z
    .array(Rule)
    .max(30)
    .refine((rs) => new Set(rs.map((r) => r.id)).size === rs.length, "two rules have the same id")
    .default([]),
});
export type PolicySettings = z.infer<typeof PolicySettings>;

/** The workspace's settings. Null when what is stored can't be read: then nothing happens by itself. */
export function policyOf(ws: Pick<WorkspaceRow, "policy">): PolicySettings | null {
  const parsed = PolicySettings.safeParse(ws.policy ?? {});
  return parsed.success ? parsed.data : null;
}
export const STRICT: PolicySettings = { ...PolicySettings.parse({}), approvers: { low: "admin", medium: "admin", high: "admin" } };

export const autonomyOf = (ws: Pick<WorkspaceRow, "auto_reply_enabled" | "policy">): Autonomy =>
  ws.auto_reply_enabled && policyOf(ws) ? "semi_autonomous" : "suggest_only";

/** Whether members may send what they write themselves: only when no decision at all is kept for admins. */
export function membersMaySend(ws: Pick<WorkspaceRow, "policy">): boolean {
  return Object.values((policyOf(ws) ?? STRICT).approvers).every((who) => who === "member");
}

/** Whether someone may approve or reject an action of this risk. */
export function mayDecide(ws: Pick<WorkspaceRow, "policy">, role: Role | null, risk: "low" | "medium" | "high"): boolean {
  if (!role) return false;
  return (policyOf(ws) ?? STRICT).approvers[risk] === "member" || role !== "member";
}

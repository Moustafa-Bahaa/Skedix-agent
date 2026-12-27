import type { z } from "zod";
import type { Usage } from "@/lib/llm";
import type { FailureKind } from "@/modules/events/failures";
import type { ActionType } from "@/modules/policy/settings";
import type { ToolScope } from "./scope";

/** What a tool is, and what calling one gives back. Types only; engine.ts gives them their meaning. */

/** What a caller may be allowed to do. A tool names what it needs; the caller must hold all of it. */
export type Permission =
  | "conversation:read"
  | "conversation:write"
  | "customer:read"
  | "knowledge:read"
  | "memory:read"
  | "reply:draft"
  | "reply:send"
  | "owner:notify"
  | "content:moderate";

/**
 * low:    looks something up, or prepares something. May be dropped half way.
 * medium: changes our own inbox, or tells the owner.
 * high:   people outside see it. Always put to the policy engine, and never runs without being on record first.
 */
export type Risk = "low" | "medium" | "high";

/** ask: a person may still let this very action through. deny: not this way at all. */
export type Verdict = { verdict: "allow"; reason?: string } | { verdict: "ask" | "deny"; reason: string };

/** done: it happened. not_done: it certainly did not. unknown: nobody can tell yet. */
export type Outcome = "done" | "not_done" | "unknown";

export interface Done<O> {
  output: O;
  /** For the record. Short and safe: a status, a count. Never what people wrote, or the reply. */
  detail: string;
  /** Set by high risk tools when it didn't simply happen. */
  outcome?: Outcome;
  /** Set by tools that ask the model. */
  model?: string;
  usage?: Usage;
}

interface Base<N extends string, I, O> {
  name: N;
  /** Says what it does, for whoever chooses between tools. */
  description: string;
  /** Strict objects only: a field it doesn't know is refused (registry.ts checks this). */
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  permissions: readonly [Permission, ...Permission[]];
  /** It calls the model, so it counts against a run's model limits. */
  usesModel?: true;
  /** Why it can't be used on this target, or null. */
  unfit?(scope: ToolScope): string | null;
  run(scope: ToolScope, input: I, signal: AbortSignal): Promise<Done<O>>;
}
type Policy<I> = (scope: ToolScope, input: I) => Promise<Verdict>;

export type Tool<N extends string = string, I = unknown, O = unknown> = Base<N, I, O> &
  (
    | { risk: "low" | "medium"; approval: "never" | "always"; policy?: Policy<I> }
    | {
        risk: "high";
        approval: "unless_policy_allows" | "always";
        /** What kind of action it is to the policy engine. */
        action: ActionType;
        /** The words others will see, for the policy engine. */
        outgoing?: (input: I) => string;
        /** What this tool asks for on top of the policy engine. */
        policy?: Policy<I>;
      }
  );
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a list of tools with different inputs
export type AnyTool = Tool<string, any, any>;

export const defineTool = <const N extends string, I, O>(t: Tool<N, I, O>) => t;

/** The steps of a call, in order. An error says at which one it stopped. */
export type CallStage = "lookup" | "input" | "permission" | "policy" | "approval" | "execution" | "result";

export type ToolErrorCode =
  | "unknown_tool"
  | "invalid_input"
  | "wrong_workspace"
  | "permission_denied"
  | "not_applicable"
  | "policy_denied"
  | "approval_required"
  | "not_recorded"
  | "cancelled"
  | "execution_failed"
  | "invalid_output";

export interface ToolError {
  code: ToolErrorCode;
  stage: CallStage;
  message: string;
  kind: FailureKind | null;
  /** Whether the same call may work later. */
  retryable: boolean;
  /** The original error, for our own code. Never stored or shown. */
  cause?: unknown;
}

/** Every call gives back one of these, and never throws. */
/** `approvalUsed`: this call, and no other, used up the approval it was given. */
export type ToolResult<I = unknown, O = unknown> = { tool: string; ms: number; approvalUsed?: true } & (
  | { ok: true; input: I; output: O; detail: string; outcome: Outcome; model?: string; usage?: Usage }
  | { ok: false; input?: I; error: ToolError }
);

/** The answer was "no", not a fault: whoever asked should choose something else. */
const REFUSALS: ToolErrorCode[] = ["permission_denied", "policy_denied", "approval_required", "not_recorded"];
export const isRefusal = (e: Pick<ToolError, "code">) => REFUSALS.includes(e.code);

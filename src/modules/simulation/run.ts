import { brandOf } from "@/lib/brand";
import { classifyRequest, draftRequest } from "@/lib/ai/requests";
import { AiRefusalError, InvalidOutputError, type LlmProvider, type Purpose } from "@/lib/llm/types";
import type { RunContext } from "@/modules/agent/context";
import { decisionFor, DOUBTFUL, type AgentDecision } from "@/modules/agent/decision";
import { PLANNERS } from "@/modules/agent/planners";
import { advance, finish, LIMITS, newState, overLimit, overModelLimit, repeats, type Ending, type Step, type StepRecord } from "@/modules/agent/state";
import { reconcile, type Classification } from "@/modules/conversations/classification";
import { detectLanguage, replyLanguage } from "@/modules/conversations/language";
import { asksOfWhat, conditionLines, conditionsIn, conflictIn, gapsIn } from "@/modules/knowledge/evidence";
import { termsOfItem } from "@/modules/knowledge/item";
import { rankKnowledge, rulesFrom, searchWords } from "@/modules/knowledge/rank";
import { historyWindow } from "@/modules/memory/window";
import { aboutOf, modelInput } from "@/modules/tools/target";
import { log } from "@/shared/log";
import type { ChannelRow, ConversationRow, KnowledgeRow, MessageRow, WorkspaceRow } from "@/shared/types";
import type { BrandLanguage, SimulationInput, Tone } from "./input";

/**
 * The playground's run: the agent's own planner, prompts, retrieval, policy and decision, over rows made up
 * here, with stand-ins for its tools and its model.
 *
 * What keeps it apart is what it can reach, not a switch: none of its imports leads to the database, a
 * platform, a provider, the queue, approvals or notifications (tests/architecture.test.ts follows them all).
 * There is no tool here that sends, so a plan that asked for one would end the run.
 */

export type SimFailure = "timeout" | "rate_limited" | "refused" | "invalid_output" | "unavailable" | "stopped";

export interface Simulation {
  simulated: true;
  status: "ok" | "failed";
  /** Set when the stand-in failed. The agent then does nothing, and the conversation waits for a person. */
  failure: SimFailure | null;
  understanding: Classification | null;
  decision: AgentDecision | null;
  reply: { text: string; confidence: number; kind: "answer" | "clarify" | "handoff"; /** The checks found nothing against it: numbers, promises and the product of a price. Not a proof that it is right. */ grounded: boolean; language: string } | null;
  /** What the model was given, in numbers. */
  context: { earlier: number; leftOut: number; deleted: number; facts: number };
  ending: Ending | null;
  steps: Pick<StepRecord, "name" | "do" | "status" | "ms">[];
  /** What a real run would put on record. No token counts: the stand-in uses none, and none are made up. */
  run: { provider: "mock"; model: string | null; ms: number; calls: { purpose: Purpose; ms: number; ok: boolean }[] };
}

const VOICE: Record<Tone, string[]> = {
  friendly: ["Friendly and warm", "Short sentences"],
  formal: ["Formal and respectful", "No slang, no emoji"],
  playful: ["Playful and light", "Short sentences"],
};
const SPEAKS: Record<BrandLanguage, string> = { "ar-EG": "Egyptian Arabic", ar: "Modern Standard Arabic", en: "English" };

const AT = new Date(0).toISOString();
const ID = { ws: "sim-workspace", channel: "sim-channel", conv: "sim-conversation", msg: "sim-message" };

/** Rows as the database would give them, of a workspace that doesn't exist. */
function madeUp(i: SimulationInput) {
  const now = new Date().toISOString();
  const ws: WorkspaceRow = {
    id: ID.ws, slug: "playground", name: i.business.name, brand: { description: i.business.description, language: SPEAKS[i.business.language], voice: VOICE[i.tone] },
    auto_reply_enabled: false, policy: {}, telegram_chat_id: null, telegram_link_code: null, created_at: AT,
  };
  const channel: ChannelRow = { id: ID.channel, workspace_id: ID.ws, platform: "facebook", external_id: "sim", page_id: "sim", name: i.business.name, username: null, access_token: null, status: "active", error: null, created_at: AT };
  const conv: ConversationRow = {
    id: ID.conv, workspace_id: ID.ws, channel_id: ID.channel, platform: "facebook", kind: i.place, thread_key: "sim", contact_id: null, contact_name: null, post_id: null, post_text: null, status: "new",
    category: null, classification: null, decision_reason: null, error: null, last_message_at: now, last_inbound_at: now, last_message_text: null, created_at: AT,
  };
  const message = (id: string, text: string, fromPage: boolean, deleted = false): MessageRow => ({
    id, conversation_id: ID.conv, workspace_id: ID.ws, direction: fromPage ? "out" : "in", sent_by: fromPage ? "owner" : "contact", external_id: null, text, author_name: null, deleted_at: deleted ? now : null, created_at: AT,
  });
  const knowledge = i.knowledge.map((f, n): KnowledgeRow => ({
    id: `sim-fact-${n + 1}`, workspace_id: ID.ws, kind: f.kind, title: f.title, body: f.body,
    data: f.kind === "pricing" ? { amount: f.amount, currency: f.currency } : f.kind === "restricted_topic" ? { words: f.body.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean).concat(f.title) } : (f.data ?? {}),
    terms: termsOfItem({ kind: f.kind, title: f.title, body: f.body, data: f.data ?? {} }), source_type: "owner", source_ref: null, document_id: null, position: null, valid_from: null, valid_until: null, confirmed_at: now, version: 1, created_by: null, updated_by: null, created_at: now, updated_at: now,
  }));
  return { ws, channel, conv, msg: message(ID.msg, i.message, false), earlier: i.history.map((t, n) => message(`sim-earlier-${n + 1}`, t.text, t.from === "page", t.deleted)), knowledge };
}

function failureOf(err: unknown): SimFailure {
  if (err instanceof AiRefusalError) return "refused";
  if (err instanceof InvalidOutputError) return "invalid_output";
  const status = (err as { status?: number } | null)?.status;
  return status === 408 ? "timeout" : status === 429 ? "rate_limited" : "unavailable";
}

/** Ends a run the agent's own limits would have ended. */
class Stopped extends Error {}

export async function simulate(input: SimulationInput, provider: LlmProvider): Promise<Simulation> {
  const started = performance.now();
  const { ws, channel, conv, msg, earlier, knowledge } = madeUp(input);
  const brand = brandOf(ws);
  const history = historyWindow(earlier, conv, msg);
  const ctx: RunContext = { ws, channel, conv, msg, brand, history, rules: rulesFrom(knowledge), draftOnly: false, ownerActed: async () => false };
  const state = newState("answer_message");
  const { facts } = state;
  const calls: Simulation["run"]["calls"] = [];
  let model: string | null = null;

  async function asking<T extends { model: string }>(purpose: Purpose, ask: () => Promise<T>): Promise<T> {
    const limit = overModelLimit(state, LIMITS);
    if (limit) throw new Stopped(limit);
    state.modelCalls++;
    const at = performance.now();
    const call = { purpose, ms: 0, ok: false };
    calls.push(call);
    try {
      const r = await ask();
      call.ok = true;
      model = r.model;
      return r;
    } finally {
      call.ms = performance.now() - at;
    }
  }
  const matches = () => (facts.results.search_brand_knowledge?.ok ? facts.results.search_brand_knowledge.output.matches : []);
  const done = <O>(tool: string, output: O) => ({ tool, ms: 0, ok: true as const, input: {}, output, detail: "simulated", outcome: "done" as const });

  /** The tools this run has. Each only looks at what was made up above, or says what would have happened. */
  const TOOLS: Record<string, () => Promise<unknown>> = {
    search_brand_knowledge: async () => done("search_brand_knowledge", { matches: rankKnowledge(brand, knowledge, searchWords(msg.text.slice(0, 500), aboutOf(conv, history))) }),
    recall_memory: async () => done("recall_memory", { notes: [] }),
    generate_reply_draft: async () => {
      const cls = facts.classification!;
      const found = matches();
      const { how, args } = draftRequest(brand, modelInput(ctx), cls, {
        examples: [], knowledge: found, guidelines: [], avoid: ctx.rules?.restricted.map((t) => t.title) ?? [], notes: [], earlier: [],
        unclear: cls.intent ? asksOfWhat([cls.intent, ...(cls.secondaryIntents ?? [])], found, { text: msg.text, about: aboutOf(conv, history) }) : null,
        unknown: cls.intent ? gapsIn([cls.intent, ...(cls.secondaryIntents ?? [])], found, { text: msg.text, about: aboutOf(conv, history) }) : [],
        conditions: cls.intent ? conditionsIn([cls.intent, ...(cls.secondaryIntents ?? [])], found).flatMap((c) => conditionLines(c)) : [],
        conflicting: Boolean(conflictIn(found, { text: msg.text, about: aboutOf(conv, history) })),
      });
      const r = await asking("draft", () => provider[how](args));
      return done("generate_reply_draft", {
        text: r.data.reply, model: r.model, confidence: r.data.confidence, kind: r.data.kind, missing: r.data.missing,
        sources: found.map(({ id, kind, title, version }) => ({ type: "knowledge" as const, id, kind, title, version })),
      });
    },
    request_approval: async () => done("request_approval", { draftId: "sim-draft" }),
    escalate_conversation: async () => done("escalate_conversation", { status: "needs_owner" }),
    mark_conversation_handled: async () => done("mark_conversation_handled", { status: "ignored" }),
  };

  async function perform(step: Exclude<Step, { do: "finish" }>) {
    if (step.do === "think") {
      const r = await asking("classify", () => provider.fast(classifyRequest(brand, modelInput(ctx))));
      facts.classification = reconcile(r.data);
      return;
    }
    const tool = TOOLS[step.tool];
    if (!tool) throw new Stopped(`no such tool here: ${step.tool}`);
    (facts.results as Record<string, unknown>)[step.tool] = await tool();
  }

  let failure: SimFailure | null = null;
  try {
    advance(state, "building_context");
    while (!state.end) {
      advance(state, "deciding");
      const step = PLANNERS.answer_message(ctx, facts);
      if (step.do === "finish") {
        finish(state, step.ending, step.outcome, step.why);
        break;
      }
      const limit = overLimit(state, LIMITS);
      if (limit || repeats(state, step)) throw new Stopped(limit ?? "went in circles");
      state.iterations++;
      const at = performance.now();
      const record: StepRecord = { n: state.iterations, do: step.do, name: step.do === "think" ? step.what : step.tool, why: step.why, status: "running", at: new Date().toISOString() };
      state.steps.push(record);
      advance(state, step.do === "think" ? "thinking" : "acting");
      try {
        await perform(step);
        record.status = "ok";
      } catch (err) {
        record.status = "failed";
        throw err;
      } finally {
        record.ms = performance.now() - at;
      }
      advance(state, "evaluating");
    }
  } catch (err) {
    failure = err instanceof Stopped ? "stopped" : failureOf(err);
    finish(state, failure === "timeout" ? "timed_out" : failure === "stopped" ? "limit_reached" : "failed", "error", failure);
  }

  const decision = failure ? null : decisionFor(ctx, facts);
  const drafted = facts.results.generate_reply_draft;
  // Nobody answers spam, or something that is about to be hidden.
  const answers = decision && !["ignore", "recommend_moderation"].includes(decision.permitted) && !(decision.rule === "spam");
  const ms = performance.now() - started;
  log.info("[simulation] finished", { provider: "mock", behaviour: input.behaviour, ms: Math.round(ms), calls: calls.length, ending: state.end?.ending ?? "none", proposed: decision?.proposed, permitted: decision?.permitted, rule: decision?.rule, failure: failure ?? undefined });
  return {
    simulated: true, status: failure ? "failed" : "ok", failure,
    understanding: facts.classification ?? null, decision,
    reply: answers && drafted?.ok
      ? {
          text: drafted.output.text, confidence: drafted.output.confidence, kind: drafted.output.kind ?? "answer",
          grounded: !decision.rules.some((r) => DOUBTFUL.includes(r.rule)), language: replyLanguage(detectLanguage(msg.text), brand.language).code,
        }
      : null,
    context: { earlier: history.length, leftOut: earlier.length - history.length, deleted: earlier.filter((m) => m.deleted_at).length, facts: matches().length },
    ending: state.end?.ending ?? null,
    steps: state.steps.map(({ name, do: kind, status, ms: took }) => ({ name, do: kind, status, ms: took })),
    run: { provider: "mock", model, ms, calls },
  };
}

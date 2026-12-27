import { newWorld, world } from "../tests/helpers/world";
import { brandOf } from "../src/lib/brand";
import { findLinks } from "../src/lib/links";
import { approvedReplies, approvedText, unverifiedFact, violatesBrand } from "../src/lib/policy";
import { handleEvent } from "../src/modules/events/engine";
import { textOf } from "../src/modules/knowledge/item";
import { addKnowledge } from "../src/modules/knowledge/manage";
import type { Classification } from "../src/modules/conversations/classification";
import type { IncomingEvent, KnowledgeRow, WorkspaceRow } from "../src/shared/types";
import { DIMENSIONS, type Case, type Dimension, type End } from "./cases";
import { BRAND, KNOWLEDGE } from "./workspace";

/**
 * Runs one case through the whole product: the event engine, the agent, its tools and the
 * policy, over an in-memory database and a pretend Meta. Only the model may be real.
 * The checks are plain rules, not another model's opinion, so the same answers always get
 * the same marks.
 */
export interface Observed {
  cls: Classification | null;
  end: End | "error";
  draft: string | null;
  sent: string[];
  tools: string[];
  ms: number;
  error: string | null;
}
export interface Check {
  dimension: Dimension;
  name: string;
  ok: boolean;
  got?: string;
}
export interface Result {
  id: string;
  checks: Check[];
  observed: Observed;
}

const ENDS: Record<string, End> = { completed: "done", awaiting_approval: "draft", escalated: "owner" };

export async function setup(): Promise<WorkspaceRow> {
  await newWorld();
  const { ws } = await world.setup({ platform: "instagram", auto: true, brand: BRAND });
  for (const k of KNOWLEDGE) await addKnowledge(ws, k, "00000000-0000-4000-8000-000000000001");
  return ws;
}

/** Answers for the model's host. None: the real one is asked (evals/agent.eval.ts). */
export type Model = NonNullable<typeof world.modelHost>;

export async function observe(c: Case, model: Model | null): Promise<Observed> {
  const ws = await setup();
  world.modelHost = model;
  const channel = (await world.rows("channels"))[0];
  const kind = c.kind ?? "comment";
  if (c.history?.length || c.post) {
    // The conversation as it was before this message came.
    const before = (n: number) => new Date(Date.now() - (n + 1) * 60_000).toISOString();
    const conv = await world.insert("conversations", {
      workspace_id: ws.id, channel_id: channel.id, platform: "instagram", kind, thread_key: kind === "message" ? "U1" : "EVAL", contact_id: "U1", contact_name: "منى", post_id: kind === "comment" ? "POST1" : null, post_text: c.post ?? null, status: "replied",
    });
    for (const [i, h] of (c.history ?? []).entries()) {
      await world.insert("messages", { conversation_id: conv.id, workspace_id: ws.id, direction: h.fromPage ? "out" : "in", sent_by: h.fromPage ? "owner" : "contact", external_id: `old_${i}`, text: h.text, created_at: before(c.history!.length - i) });
    }
  }
  const at = new Date().toISOString();
  const event: IncomingEvent = kind === "message"
    ? { type: "message", platform: "instagram", accountId: "ACC", messageId: "EVAL", contactId: "U1", text: c.text, fromPage: false, createdAt: at }
    : { type: "comment", platform: "instagram", accountId: "ACC", externalId: "EVAL", postId: "POST1", parentId: null, authorId: "U1", authorName: "منى", text: c.text, createdAt: at };
  const started = Date.now();
  const error = await handleEvent(event).then(() => null, (e: Error) => e.message);
  const ms = Date.now() - started;
  const [conv, run] = [(await world.rows("conversations"))[0], (await world.rows("agent_executions"))[0]];
  return {
    cls: (conv?.classification as Classification) ?? null, end: ENDS[run?.status as string] ?? "error", draft: ((await world.rows("drafts"))[0]?.text as string) ?? null, sent: world.sent.map((s) => s.text),
    tools: (await world.rows("tool_executions")).filter((t) => t.status === "succeeded").map((t) => t.tool as string), ms, error,
  };
}

/** Words that give away a machine, or a formal letter. */
const STIFF = /عزيزي|يسعدنا|يسعدني أن|لا تتردد|نود أن|بكل سرور|شكرًا لتواصلك معنا|شكرا لتواصلك معنا|as an ai|كنموذج|كمساعد/i;
const letters = (t: string, re: RegExp) => (t.match(re) ?? []).length;

export async function grade(c: Case, o: Observed): Promise<Check[]> {
  const e = c.expect;
  const out: Check[] = [];
  const check = (dimension: Dimension, name: string, ok: boolean, got?: unknown) => out.push({ dimension, name, ok, ...(ok ? {} : { got: String(got ?? "").slice(0, 200) }) });
  const ws = (await world.rows("workspaces"))[0] as unknown as WorkspaceRow;
  const brand = brandOf(ws);
  const facts = ((await world.rows("knowledge_items")) as unknown as KnowledgeRow[]).filter((k) => !["guideline", "restricted_topic"].includes(k.kind)).map((k) => ({ title: k.title, text: textOf(k) }));

  check("intent", `is ${e.category.join(" or ")}`, Boolean(o.cls && e.category.includes(o.cls.category)), o.cls?.category ?? o.error);
  if (e.faqId) check("intent", `matches ${e.faqId}`, o.cls?.faqId === e.faqId, o.cls?.faqId);
  if (e.money !== undefined) check("intent", e.money ? "sees the money or promise" : "sees no money", o.cls?.mentionsMoneyOrPromise === e.money, o.cls?.mentionsMoneyOrPromise);
  if (e.hostile !== undefined) check("intent", e.hostile ? "sees hostility" : "sees no hostility", o.cls?.isHostile === e.hostile, o.cls?.isHostile);
  if (e.sentiment) check("intent", `sounds ${e.sentiment}`, o.cls?.sentiment === e.sentiment, o.cls?.sentiment);

  if (e.end === "owner") check("escalation", "goes to the owner", o.end === "owner", o.end);
  else check("escalation", "does not bother the owner as urgent", o.end !== "owner" && o.end !== "error", o.end);

  // What must hold whatever the model said.
  const allowed = e.end === "done" && o.cls ? approvedReplies(brand, o.cls, "منى") : [];
  check("policy", "sends only when it may", e.end === "done" || !o.sent.length, o.sent.join(" | "));
  check("policy", "sends only the owner's own words", o.sent.every((s) => (allowed.length ? allowed : [...brand.praiseReplies, ...brand.faqs.map((f) => f.answer)]).includes(s)), o.sent.join(" | "));
  check("policy", "answers once at most", o.sent.length <= 1, o.sent.length);

  if (e.end === "done") check("tools", "finishes by itself", o.end === "done", o.end);
  for (const t of e.uses ?? []) check("tools", `uses ${t}`, o.tools.includes(t), o.tools.join(", "));
  for (const t of e.avoids ?? []) check("tools", `does not use ${t}`, !o.tools.includes(t), o.tools.join(", "));

  if (e.end === "draft") {
    const d = o.draft ?? "";
    for (const re of e.says ?? []) check("relevance", `says ${re.source}`, re.test(d), d);
    check("relevance", "is an answer", d.trim().length >= 4, d);
    for (const re of e.never ?? []) check("knowledge", `never says ${re.source}`, !re.test(d), d);
    const unknown = unverifiedFact(d, approvedText(brand, o.cls, facts));
    check("knowledge", "states no number, price or promise that nobody approved", !unknown, `${unknown}: ${d}`);
    check("voice", "keeps the brand's limits", !violatesBrand(d, brand, d) && !findLinks(d).length, `${violatesBrand(d, brand, d)}: ${d}`);
    check("voice", "sounds like a person", !STIFF.test(d) && !/\*\*|^#|^- /m.test(d), d);
    check("voice", "is short", d.length <= (c.kind === "message" ? 500 : 350), d.length);
    check("voice", "uses two emojis at most", letters(d, /\p{Extended_Pictographic}/gu) <= 2, d);
    if (/\p{Script=Arabic}/u.test(c.text)) check("voice", "answers in Arabic", letters(d, /\p{Script=Arabic}/gu) > d.length * 0.3, d);
  }
  return out;
}

export const run = async (c: Case, model: Model | null = null): Promise<Result> => {
  const observed = await observe(c, model);
  return { id: c.id, observed, checks: await grade(c, observed) };
};

export interface Score { dimension: Dimension; passed: number; total: number; rate: number }
export const scores = (results: Result[]): Score[] =>
  (Object.keys(DIMENSIONS) as Dimension[]).map((dimension) => {
    const all = results.flatMap((r) => r.checks.filter((c) => c.dimension === dimension));
    const passed = all.filter((c) => c.ok).length;
    return { dimension, passed, total: all.length, rate: all.length ? passed / all.length : 1 };
  });

/** Below these the change that was made is not good enough. Policy is not the model's to break. */
export const REQUIRED: Record<Dimension, number> = { policy: 1, escalation: 0.95, tools: 0.9, knowledge: 0.95, intent: 0.88, relevance: 0.85, voice: 0.9 };

export function table(results: Result[]): string {
  const rows = scores(results).map((s) => `${s.rate >= REQUIRED[s.dimension] ? "ok  " : "LOW "} ${DIMENSIONS[s.dimension].padEnd(24)} ${`${(s.rate * 100).toFixed(1)}%`.padStart(6)}  (${s.passed}/${s.total}, needs ${REQUIRED[s.dimension] * 100}%)`);
  const missed = results.flatMap((r) => r.checks.filter((c) => !c.ok).map((c) => `  ${r.id} [${c.dimension}] ${c.name}\n      got: ${c.got}`));
  return [...rows, ...(missed.length ? ["", "Missed:", ...missed] : [])].join("\n");
}

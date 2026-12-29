import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { findDocumentHeads, findKnowledge, findKnowledgeByIds, listKnowledgeRows } from "@/lib/knowledge-store";
import { keywords } from "@/lib/words";
import type { DraftSource, KnowledgeRow } from "@/shared/types";
import type { Question } from "./evidence";
import { inspect, type Inspection } from "./inspect";
import { documentState, markOf, productOf, RULE_KINDS, stateOf, type State, type WorkspaceRules } from "./item";
import { rankKnowledge, rulesFrom, searchWords, type Snippet } from "./rank";

export type { Snippet } from "./rank";

/**
 * The approved facts that fit a question best, each with its source. Found by shared words,
 * not by a vector index: a workspace knows hundreds of short things, and an exact word
 * ("بكام", a product's name) is what decides between them.
 */
export async function searchKnowledge(workspaceId: string, brand: BrandProfile, query: string, o: { about?: string | null; limit?: number } = {}): Promise<Snippet[]> {
  const words = searchWords(query, o.about);
  const found = new Map<string, KnowledgeRow>();
  if (words.terms.length) for (const k of await findKnowledge(workspaceId, words.terms)) found.set(k.id, k);
  if (words.wantsPrice) for (const k of await listKnowledgeRows(workspaceId, ["pricing", "product"], 60)) found.set(k.id, k);
  // What was found under one name may be on file under its other names as well: a second look, so that a price
  // written in the other language is seen beside this one, and the two are compared.
  const other = new Set(rankKnowledge(brand, found.values(), words, o.limit).flatMap((h) => (h.kind === "product" ? [h.title, ...(productOf(h)?.aliases ?? [])] : [])).flatMap((n) => [...keywords(n)]));
  const more = [...other].filter((w) => !words.terms.includes(w)).slice(0, 80);
  if (more.length) for (const k of await findKnowledge(workspaceId, more)) found.set(k.id, k);
  return rankKnowledge(brand, found.values(), words, o.limit);
}

/**
 * What a draft was written from and doesn't hold any more: edited since, put away, ended, gone, or a price or a
 * stock that nobody has confirmed for too long. The last one has no new version, so the version alone proves
 * nothing: each source has to be in use right now as well. Looked up when someone sends or approves the draft;
 * when it can't be, this throws, and nothing goes out. Returns the titles, as they were.
 */
export async function changedSources(workspaceId: string, brand: BrandProfile, sources: DraftSource[] | null | undefined): Promise<string[]> {
  const known = (sources ?? []).filter((s) => s.type === "knowledge" && !s.aside);
  if (!known.length) return [];
  const own = known.filter((s) => s.kind !== "faq");
  const ids = (documents: boolean) => own.filter((s) => (s.kind === "document") === documents).map((s) => s.id);
  const [items, documents] = await Promise.all([findKnowledgeByIds(workspaceId, ids(false)), findDocumentHeads(workspaceId, ids(true))]);
  const now = new Map<string, { version: number; state: State }>();
  for (const k of items) now.set(k.id, { version: k.version, state: stateOf(k) });
  for (const d of documents) now.set(d.id, { version: d.version, state: documentState(d) });
  for (const f of brand.faqs) if (approvedAnswer(f)) now.set(f.id, { version: markOf(approvedAnswer(f)!), state: "active" });
  // An FAQ in a draft from before they were marked has no version, and nothing can say that it is as it was.
  const holds = (s: DraftSource) => { const k = now.get(s.id); return k?.version === s.version && (k.state === "active" || (s.withheld === true && k.state === "needs_confirming")); };
  return [...new Set(known.filter((s) => !holds(s)).map((s) => s.title))];
}

/** The rules that apply to every answer of the workspace, as they are right now. */
export const workspaceRules = async (workspaceId: string): Promise<WorkspaceRules> => rulesFrom(await listKnowledgeRows(workspaceId, [...RULE_KINDS], 200));

/** What the assistant would find for a made-up question (inspect.ts). Reads this workspace only, asks no model and writes nothing. */
export async function inspectQuestion(workspaceId: string, brand: BrandProfile, q: Question): Promise<Inspection> {
  const text = q.text.slice(0, 500);
  const [facts, rules, rows] = await Promise.all([searchKnowledge(workspaceId, brand, text, { about: q.about }), workspaceRules(workspaceId), listKnowledgeRows(workspaceId, ["product", "pricing", "policy", "question", "document"], 900)]);
  return inspect(brand, rules, facts, rows, { text, about: q.about });
}

import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { findDocumentHeads, findKnowledge, findKnowledgeByIds, listKnowledgeRows } from "@/lib/knowledge-store";
import { keywords } from "@/lib/words";
import type { DraftSource, KnowledgeRow } from "@/shared/types";
import type { Question } from "./evidence";
import { inspect, type Inspection } from "./inspect";
import { documentState, productOf, RULE_KINDS, usable, type WorkspaceRules } from "./item";
import { markOf, rankKnowledge, rulesFrom, searchWords, type Snippet } from "./rank";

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
 * What a draft was written from and is no longer so: edited since, put away, ended, or gone. A draft holds the
 * words of its day, so it can't go out as it is on the strength of a fact that has changed. Looked up when
 * someone sends or approves it. Returns the titles, as they were.
 */
export async function changedSources(workspaceId: string, brand: BrandProfile, sources: DraftSource[] | null | undefined): Promise<string[]> {
  const known = (sources ?? []).filter((s) => s.type === "knowledge");
  if (!known.length) return [];
  const own = known.filter((s) => s.kind !== "faq");
  const ids = (documents: boolean) => own.filter((s) => (s.kind === "document") === documents).map((s) => s.id);
  const [items, documents] = await Promise.all([findKnowledgeByIds(workspaceId, ids(false)), findDocumentHeads(workspaceId, ids(true))]);
  const now = new Map<string, number>();
  for (const k of items) if (usable(k)) now.set(k.id, k.version);
  for (const d of documents) if (documentState(d) === "active") now.set(d.id, d.version);
  for (const f of brand.faqs) if (approvedAnswer(f)) now.set(f.id, markOf(approvedAnswer(f)!));
  // A draft from before FAQs were marked says nothing about theirs.
  return [...new Set(known.filter((s) => (s.version === null ? !now.has(s.id) : now.get(s.id) !== s.version)).map((s) => s.title))];
}

/** The rules that apply to every answer of the workspace, as they are right now. */
export const workspaceRules = async (workspaceId: string): Promise<WorkspaceRules> => rulesFrom(await listKnowledgeRows(workspaceId, [...RULE_KINDS], 200));

/** What the assistant would find for a made-up question (inspect.ts). Reads this workspace only, asks no model and writes nothing. */
export async function inspectQuestion(workspaceId: string, brand: BrandProfile, q: Question): Promise<Inspection> {
  const text = q.text.slice(0, 500);
  const [facts, rules, rows] = await Promise.all([searchKnowledge(workspaceId, brand, text, { about: q.about }), workspaceRules(workspaceId), listKnowledgeRows(workspaceId, ["product", "pricing", "policy", "question", "document"], 900)]);
  return inspect(brand, rules, facts, rows, { text, about: q.about });
}

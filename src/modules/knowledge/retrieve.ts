import type { BrandProfile } from "@/lib/brand";
import { findKnowledge, listKnowledgeRows } from "@/lib/knowledge-store";
import type { KnowledgeRow } from "@/shared/types";
import { RULE_KINDS, type WorkspaceRules } from "./item";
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
  if (words.wantsPrice) for (const k of await listKnowledgeRows(workspaceId, ["pricing"], 30)) found.set(k.id, k);
  return rankKnowledge(brand, found.values(), words, o.limit);
}

/** The rules that apply to every answer of the workspace, as they are right now. */
export const workspaceRules = async (workspaceId: string): Promise<WorkspaceRules> => rulesFrom(await listKnowledgeRows(workspaceId, [...RULE_KINDS], 200));

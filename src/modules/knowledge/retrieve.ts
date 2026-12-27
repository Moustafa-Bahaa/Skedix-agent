import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { findKnowledge, listKnowledgeRows } from "@/lib/knowledge-store";
import { asksPrice } from "@/lib/policy";
import { keywords } from "@/lib/words";
import type { KnowledgeRow } from "@/shared/types";
import { RULE_KINDS, stateOf, textOf, type WorkspaceRules } from "./item";

/** A fact found for a question, and where it comes from. Always written or approved by a person. */
export interface Snippet {
  /** The FAQ, the item, or the document (then `part` says which part of it). */
  id: string;
  part: number | null;
  kind: string;
  title: string;
  text: string;
  version: number | null;
  updatedAt: string | null;
  source: { type: "settings" | "owner" | "import" | "document"; ref: string | null };
}

const MAX_CHARS = 5000;

/**
 * The approved facts that fit a question best, each with its source. Found by shared words,
 * not by a vector index: a workspace knows hundreds of short things, and an exact word
 * ("بكام", a product's name) is what decides between them.
 */
export async function searchKnowledge(workspaceId: string, brand: BrandProfile, query: string, o: { about?: string | null; limit?: number } = {}): Promise<Snippet[]> {
  const asked = keywords(query);
  // The post says what "it" is in "how much is it?", but weighs less than the question.
  const around = new Set([...keywords((o.about ?? "").slice(0, 600))].filter((w) => !asked.has(w)));
  const wantsPrice = asksPrice(query);
  const terms = [...asked, ...around].slice(0, 80);

  const found = new Map<string, KnowledgeRow>();
  if (terms.length) for (const k of await findKnowledge(workspaceId, terms)) found.set(k.id, k);
  if (wantsPrice) for (const k of await listKnowledgeRows(workspaceId, ["pricing"], 30)) found.set(k.id, k);

  const score = (title: Set<string>, all: Set<string>) => {
    let n = 0;
    for (const w of asked) n += title.has(w) ? 3 : all.has(w) ? 2 : 0;
    for (const w of around) n += title.has(w) || all.has(w) ? 1 : 0;
    return n;
  };
  const hits: { score: number; hit: Snippet }[] = [];
  for (const f of brand.faqs) {
    const text = approvedAnswer(f);
    if (!text) continue;
    const n = score(keywords([f.question, ...f.examples].join(" ")), keywords(text));
    hits.push({ score: n, hit: { id: f.id, part: null, kind: "faq", title: f.question, text, version: null, updatedAt: null, source: { type: "settings", ref: null } } });
  }
  for (const k of found.values()) {
    if ((RULE_KINDS as readonly string[]).includes(k.kind) || stateOf(k) !== "active") continue;
    const n = score(keywords(k.title), new Set(k.terms)) + (wantsPrice && k.kind === "pricing" ? 2 : 0);
    hits.push({
      score: n,
      hit: {
        id: k.document_id ?? k.id, part: k.position, kind: k.kind, title: k.title, text: textOf(k), version: k.version, updatedAt: k.updated_at,
        source: { type: k.source_type, ref: k.source_ref },
      },
    });
  }
  let chars = 0;
  return hits
    .filter((h) => h.score >= 2) // one word shared with the post alone is chance
    .sort((a, b) => b.score - a.score || (b.hit.updatedAt ?? "").localeCompare(a.hit.updatedAt ?? ""))
    .slice(0, o.limit ?? 5)
    .map((h) => h.hit)
    .filter((h) => (chars += h.text.length) <= MAX_CHARS);
}

/** The rules that apply to every answer of the workspace, as they are right now. */
export async function workspaceRules(workspaceId: string): Promise<WorkspaceRules> {
  const rows = (await listKnowledgeRows(workspaceId, [...RULE_KINDS], 200)).filter((k) => stateOf(k) === "active");
  return {
    guidelines: rows.filter((k) => k.kind === "guideline").map((k) => ({ id: k.id, title: k.title, text: k.body, version: k.version })),
    restricted: rows.filter((k) => k.kind === "restricted_topic").map((k) => ({ id: k.id, title: k.title, words: (k.data as { words: string[] }).words })),
  };
}

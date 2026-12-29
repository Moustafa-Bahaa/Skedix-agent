import { brandOf } from "@/lib/brand";
import { logAction } from "@/lib/db";
import {
  countDocuments, countKnowledge, deleteKnowledgeDocument, deleteKnowledgeRow, findDocument, findKnowledgeRow, insertKnowledge, listDocumentRows, listFirstParts, listKnowledgeRows,
  saveDocumentRow, updateKnowledgeRow,
} from "@/lib/knowledge-store";
import { AppError, ConflictError, NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid, storable } from "@/shared/text";
import type { KnowledgeRow, WorkspaceRow } from "@/shared/types";
import { detectRisks } from "@/modules/policy/risks";
import { checkHealth, sectionOf } from "./health";
import { datesOf, documentState, draftFrom, putAway, RULE_KINDS, splitDocument, stateOf, termsOf, termsOfItem, type DocumentInput, type KnowledgeInput, type State } from "./item";

/**
 * What people do with their workspace's knowledge. Only people: nothing the model writes
 * ends up here, and there is no agent tool that can change it. Every call works inside the
 * given workspace; an id from anywhere else is simply not found.
 */

const MAX_FACTS = 500;
const MAX_RULES = 100;
const MAX_DOCUMENTS = 30;
const FACT_KINDS: KnowledgeRow["kind"][] = ["product", "pricing", "policy", "question"];
const isRule = (kind: string) => (RULE_KINDS as readonly string[]).includes(kind);

const changed = () => new ConflictError("حد تاني عدّل المعلومة دي. حدّث الصفحة وجرّب تاني", "knowledge_changed");

async function audit(ws: WorkspaceRow, kind: string, id: string, actor: string, detail: object) {
  await logAction(ws, kind, id, { actor, ...detail }).catch((e) => log.error("[audit]", e));
}

const columns = (i: KnowledgeInput) => {
  const data: Record<string, unknown> = ("data" in i ? i.data : undefined) ?? {};
  const row = { kind: i.kind, title: storable(i.title), body: storable(i.body), data };
  return { ...row, terms: termsOfItem(row), source_ref: i.sourceRef && storable(i.sourceRef), valid_from: i.draft ? draftFrom(i.validFrom) : i.validFrom, valid_until: i.validUntil };
};

/** Everything but document parts, each with whether it is in use now. */
export async function listKnowledge(ws: WorkspaceRow) {
  const rows = await listKnowledgeRows(ws.id, [...FACT_KINDS, ...RULE_KINDS], MAX_FACTS + MAX_RULES);
  return rows.map(({ terms: _t, ...k }) => ({ ...k, state: stateOf(k), dates: datesOf(k), section: isRule(k.kind) ? null : sectionOf(k) }));
}

/** What the owner should look at (health.ts), as things stand now. */
export async function knowledgeHealth(ws: WorkspaceRow) {
  const [rows, documents] = await Promise.all([listKnowledgeRows(ws.id, [...FACT_KINDS, ...RULE_KINDS], MAX_FACTS + MAX_RULES), listDocumentRows(ws.id, MAX_DOCUMENTS)]);
  return checkHealth(brandOf(ws), rows, documents);
}

export async function addKnowledge(ws: WorkspaceRow, input: KnowledgeInput, actor: string) {
  const [kinds, max] = isRule(input.kind) ? [[...RULE_KINDS], MAX_RULES] : [FACT_KINDS, MAX_FACTS];
  if ((await countKnowledge(ws.id, kinds)) >= max) throw new AppError(422, `وصلت لأقصى عدد (${max}). امسح حاجة قديمة الأول`, "knowledge_limit", { max });
  const row = await insertKnowledge({ workspace_id: ws.id, ...columns(input), source_type: "owner", created_by: actor, updated_by: actor });
  await audit(ws, "knowledge_added", row.id, actor, { kind: row.kind, version: row.version });
  return row;
}

/** What a person can say about something that is on file, without writing it again. */
export const REVIEWS = ["confirm", "approve", "archive", "restore"] as const;
export type Review = (typeof REVIEWS)[number];
const FROM: Record<Review, State[]> = { confirm: ["active", "needs_confirming"], approve: ["draft"], archive: ["active", "draft", "scheduled", "expired", "needs_confirming"], restore: ["archived"] };
/** The dates after a decision. The owner's own are never lost: they wait inside the mark, and an offer that comes back still ends when it was to end. */
function datesAfter(review: Exclude<Review, "confirm">, k: { valid_from: string | null; valid_until: string | null }) {
  const { from, until } = datesOf(k);
  if (review === "archive") return { valid_from: k.valid_from, valid_until: putAway(until) };
  // What comes back may be long out of date, so it waits to be approved like something new.
  if (review === "restore") return { valid_from: draftFrom(from), valid_until: until };
  // Approving what has already ended would look like it is in use, and it wouldn't be.
  if (until && Date.parse(until) <= Date.now()) throw new AppError(400, "تاريخ الانتهاء عدّى خلاص. عدّل التاريخ الأول", "date_in_past");
  return { valid_from: from, valid_until: until };
}
const moved = () => new ConflictError("حالة المعلومة اتغيرت. حدّث الصفحة وشوف آخر حالة", "knowledge_state");
const LOGGED = { confirm: "knowledge_confirmed", approve: "knowledge_approved", archive: "knowledge_archived", restore: "knowledge_restored" } as const;

/**
 * Confirms, approves, puts away or brings back an item, as the person saw it (`version`). Confirming says "still
 * true" and changes nothing else, so what was written from it stays good. The rest makes a new version.
 */
export async function reviewKnowledge(ws: WorkspaceRow, id: string, version: number, review: Review, actor: string) {
  const now = isUuid(id) ? await findKnowledgeRow(ws.id, id) : null;
  if (!now) throw new NotFoundError();
  if (now.version !== version) throw changed();
  if (!FROM[review].includes(stateOf(now))) throw moved();
  const at = new Date().toISOString();
  const patch = review === "confirm" ? { confirmed_at: at } : { ...datesAfter(review, now), version: version + 1, updated_by: actor, updated_at: at, ...(review === "approve" ? { confirmed_at: at } : {}) };
  const row = await updateKnowledgeRow(ws.id, id, version, patch);
  if (!row) throw changed();
  await audit(ws, LOGGED[review], id, actor, { kind: row.kind, version: row.version });
  return row;
}

/** Replaces an item, and so confirms it is true today. `version` is the one the person was looking at. */
export async function updateKnowledge(ws: WorkspaceRow, id: string, version: number, input: KnowledgeInput, actor: string) {
  const now = isUuid(id) ? await findKnowledgeRow(ws.id, id) : null;
  if (!now) throw new NotFoundError();
  if (isRule(now.kind) !== isRule(input.kind)) throw new AppError(400, "مينفعش معلومة تتحول لقاعدة، أو العكس. امسحها وضيفها من جديد", "kind_not_convertible");
  const at = new Date().toISOString();
  const row = await updateKnowledgeRow(ws.id, id, version, { ...columns(input), version: version + 1, updated_by: actor, updated_at: at, confirmed_at: at });
  if (!row) throw changed();
  await audit(ws, "knowledge_updated", id, actor, { kind: row.kind, version: row.version });
  return row;
}

export async function removeKnowledge(ws: WorkspaceRow, id: string, actor: string) {
  if (!isUuid(id) || !(await deleteKnowledgeRow(ws.id, id))) throw new NotFoundError();
  await audit(ws, "knowledge_deleted", id, actor, {});
}

/** Titles and dates only; `readDocument` has the text. */
export const listDocuments = async (ws: WorkspaceRow) => (await listDocumentRows(ws.id, MAX_DOCUMENTS)).map((d) => ({ ...d, state: documentState(d) }));

export async function readDocument(ws: WorkspaceRow, id: string) {
  const doc = isUuid(id) ? await findDocument(ws.id, id) : null;
  if (!doc) throw new NotFoundError();
  return doc;
}

const plain = (t: string) => t.replace(/\s+/g, " ").trim();

/** The document that already holds this very text, spaces aside. */
async function sameText(ws: WorkspaceRow, content: string, not: string | null): Promise<{ id: string; title: string } | null> {
  const first = plain(splitDocument(content)[0] ?? "");
  for (const p of await listFirstParts(ws.id, MAX_DOCUMENTS)) {
    if (!p.document_id || p.document_id === not || plain(p.body) !== first) continue;
    const d = await findDocument(ws.id, p.document_id);
    if (d && plain(d.content) === plain(content)) return { id: d.id, title: d.title };
  }
  return null;
}

/**
 * What a document would become, before anything is saved: the parts the assistant would look through, and what
 * the person should know before approving it. `id`: the one being edited.
 */
export async function previewDocument(ws: WorkspaceRow, input: Pick<DocumentInput, "title" | "content">, id: string | null) {
  const content = storable(input.content);
  const risks = detectRisks(content);
  return {
    parts: splitDocument(content),
    duplicate: await sameText(ws, content, id),
    /** It talks to the assistant instead of about the business. It is kept as information either way, and never obeyed. */
    instructions: risks.includes("prompt_injection"),
    /** Card numbers and the like, which don't belong in here. */
    sensitive: risks.includes("payment_data"),
  };
}

/** Adds a document, or replaces one: its old parts are gone in the same step. */
export async function saveDocument(ws: WorkspaceRow, input: DocumentInput, actor: string, replaces: { id: string; version: number } | null = null) {
  if (replaces) await readDocument(ws, replaces.id);
  else if ((await countDocuments(ws.id)) >= MAX_DOCUMENTS) throw new AppError(422, `وصلت لأقصى عدد مستندات (${MAX_DOCUMENTS}). امسح مستند قديم الأول`, "documents_limit", { max: MAX_DOCUMENTS });
  const title = storable(input.title);
  const content = storable(input.content);
  const twin = await sameText(ws, content, replaces?.id ?? null);
  if (twin) throw new ConflictError(`النص ده موجود عندك في «${twin.title}»`, "document_duplicate", { name: twin.title });
  const doc = await saveDocumentRow({
    p_workspace: ws.id, p_id: replaces?.id ?? null, p_version: replaces?.version ?? null, p_title: title, p_content: content, p_source_ref: input.sourceRef && storable(input.sourceRef),
    p_valid_from: input.draft ? draftFrom(input.validFrom) : input.validFrom, p_valid_until: input.validUntil, p_actor: actor,
    p_parts: splitDocument(content).map((body, position) => ({ position, body, terms: termsOf(title, body) })),
  });
  if (!doc) throw changed();
  await audit(ws, replaces ? "knowledge_updated" : "knowledge_added", doc.id, actor, { kind: "document", version: doc.version });
  return doc;
}

/** The same decisions for a document, all of whose parts follow it. */
export async function reviewDocument(ws: WorkspaceRow, id: string, version: number, review: Exclude<Review, "confirm">, actor: string) {
  const now = await readDocument(ws, id);
  if (now.version !== version) throw changed();
  if (!FROM[review].includes(documentState(now))) throw moved();
  const to = datesAfter(review, now);
  const doc = await saveDocumentRow({
    p_workspace: ws.id, p_id: id, p_version: version, p_title: now.title, p_content: now.content, p_source_ref: now.source_ref, p_valid_from: to.valid_from, p_valid_until: to.valid_until, p_actor: actor,
    p_parts: splitDocument(now.content).map((body, position) => ({ position, body, terms: termsOf(now.title, body) })),
  });
  if (!doc) throw changed();
  await audit(ws, LOGGED[review], id, actor, { kind: "document", version: doc.version });
  return doc;
}

export async function removeDocument(ws: WorkspaceRow, id: string, actor: string) {
  if (!isUuid(id) || !(await deleteKnowledgeDocument(ws.id, id))) throw new NotFoundError();
  await audit(ws, "knowledge_deleted", id, actor, { kind: "document" });
}

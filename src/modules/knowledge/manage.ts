import { logAction } from "@/lib/db";
import {
  countDocuments, countKnowledge, deleteKnowledgeDocument, deleteKnowledgeRow, findDocument, findKnowledgeRow, insertKnowledge, listDocumentRows, listKnowledgeRows,
  saveDocumentRow, updateKnowledgeRow,
} from "@/lib/knowledge-store";
import { AppError, ConflictError, NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid, storable } from "@/shared/text";
import type { KnowledgeRow, WorkspaceRow } from "@/shared/types";
import { RULE_KINDS, splitDocument, stateOf, termsOf, textOf, type DocumentInput, type KnowledgeInput } from "./item";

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
  const data = "data" in i ? i.data : {};
  const row = { kind: i.kind, title: storable(i.title), body: storable(i.body), data };
  return { ...row, terms: termsOf(row.title, textOf(row)), source_ref: i.sourceRef && storable(i.sourceRef), valid_from: i.validFrom, valid_until: i.validUntil };
};

/** Everything but document parts, each with whether it is in use now. */
export async function listKnowledge(ws: WorkspaceRow) {
  const rows = await listKnowledgeRows(ws.id, [...FACT_KINDS, ...RULE_KINDS], MAX_FACTS + MAX_RULES);
  return rows.map(({ terms: _t, ...k }) => ({ ...k, state: stateOf(k) }));
}

export async function addKnowledge(ws: WorkspaceRow, input: KnowledgeInput, actor: string) {
  const [kinds, max] = isRule(input.kind) ? [[...RULE_KINDS], MAX_RULES] : [FACT_KINDS, MAX_FACTS];
  if ((await countKnowledge(ws.id, kinds)) >= max) throw new AppError(422, `وصلت لأقصى عدد (${max}). امسح حاجة قديمة الأول`, "knowledge_limit", { max });
  const row = await insertKnowledge({ workspace_id: ws.id, ...columns(input), source_type: "owner", created_by: actor, updated_by: actor });
  await audit(ws, "knowledge_added", row.id, actor, { kind: row.kind, version: row.version });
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
export const listDocuments = (ws: WorkspaceRow) => listDocumentRows(ws.id, MAX_DOCUMENTS);

export async function readDocument(ws: WorkspaceRow, id: string) {
  const doc = isUuid(id) ? await findDocument(ws.id, id) : null;
  if (!doc) throw new NotFoundError();
  return doc;
}

/** Adds a document, or replaces one: its old parts are gone in the same step. */
export async function saveDocument(ws: WorkspaceRow, input: DocumentInput, actor: string, replaces: { id: string; version: number } | null = null) {
  if (replaces) await readDocument(ws, replaces.id);
  else if ((await countDocuments(ws.id)) >= MAX_DOCUMENTS) throw new AppError(422, `وصلت لأقصى عدد مستندات (${MAX_DOCUMENTS}). امسح مستند قديم الأول`, "documents_limit", { max: MAX_DOCUMENTS });
  const title = storable(input.title);
  const content = storable(input.content);
  const doc = await saveDocumentRow({
    p_workspace: ws.id, p_id: replaces?.id ?? null, p_version: replaces?.version ?? null, p_title: title, p_content: content, p_source_ref: input.sourceRef && storable(input.sourceRef),
    p_valid_from: input.validFrom, p_valid_until: input.validUntil, p_actor: actor,
    p_parts: splitDocument(content).map((body, position) => ({ position, body, terms: termsOf(title, body) })),
  });
  if (!doc) throw changed();
  await audit(ws, replaces ? "knowledge_updated" : "knowledge_added", doc.id, actor, { kind: "document", version: doc.version });
  return doc;
}

export async function removeDocument(ws: WorkspaceRow, id: string, actor: string) {
  if (!isUuid(id) || !(await deleteKnowledgeDocument(ws.id, id))) throw new NotFoundError();
  await audit(ws, "knowledge_deleted", id, actor, { kind: "document" });
}

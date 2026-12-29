import type { DocumentRow, KnowledgeRow } from "@/shared/types";
import { check, checkCount, db } from "./db";

/** The knowledge_items and knowledge_documents tables (migration 0009). Every function works inside one workspace. */

const items = () => db().from("knowledge_items");
const documents = () => db().from("knowledge_documents");

/** Items and document parts that share a word with `terms`, newest first. Expired ones are left out. */
export async function findKnowledge(workspaceId: string, terms: string[], limit = 300): Promise<KnowledgeRow[]> {
  return check(
    await items()
      .select("*")
      .eq("workspace_id", workspaceId)
      .overlaps("terms", terms)
      .or(`valid_until.is.null,valid_until.gt.${new Date().toISOString()}`)
      .order("updated_at", { ascending: false })
      .limit(limit),
  ) as KnowledgeRow[];
}

export async function listKnowledgeRows(workspaceId: string, kinds: KnowledgeRow["kind"][], limit: number): Promise<KnowledgeRow[]> {
  return check(await items().select("*").eq("workspace_id", workspaceId).in("kind", kinds).order("updated_at", { ascending: false }).limit(limit)) as KnowledgeRow[];
}

/** Items by their ids. Parts of a document aren't among them: a document is looked up as a whole, below. */
export async function findKnowledgeByIds(workspaceId: string, ids: string[]): Promise<KnowledgeRow[]> {
  return ids.length ? (check(await items().select("*").eq("workspace_id", workspaceId).in("id", ids).is("document_id", null)) as KnowledgeRow[]) : [];
}

export async function countKnowledge(workspaceId: string, kinds: KnowledgeRow["kind"][]): Promise<number> {
  return checkCount(await items().select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).in("kind", kinds));
}

/** Parts of a document are changed with the document, so the functions below don't see them. */
export async function findKnowledgeRow(workspaceId: string, id: string): Promise<KnowledgeRow | null> {
  return check(await items().select("*").eq("workspace_id", workspaceId).eq("id", id).is("document_id", null).maybeSingle()) as KnowledgeRow | null;
}

export async function insertKnowledge(
  k: Pick<KnowledgeRow, "workspace_id" | "kind" | "title" | "body" | "data" | "terms" | "source_type" | "source_ref" | "valid_from" | "valid_until" | "created_by" | "updated_by">,
): Promise<KnowledgeRow> {
  return check(await items().insert(k).select("*").single()) as KnowledgeRow;
}

/** Null when it changed since `version`. */
export async function updateKnowledgeRow(workspaceId: string, id: string, version: number, patch: Partial<KnowledgeRow>): Promise<KnowledgeRow | null> {
  const rows = check(await items().update(patch).eq("workspace_id", workspaceId).eq("id", id).eq("version", version).is("document_id", null).select("*")) as KnowledgeRow[];
  return rows[0] ?? null;
}

export async function deleteKnowledgeRow(workspaceId: string, id: string): Promise<boolean> {
  return (check(await items().delete().eq("workspace_id", workspaceId).eq("id", id).is("document_id", null).select("id")) as { id: string }[]).length > 0;
}

export async function listDocumentRows(workspaceId: string, limit: number): Promise<Omit<DocumentRow, "content">[]> {
  return check(
    await documents()
      .select("id,workspace_id,title,source_ref,valid_from,valid_until,version,created_by,updated_by,created_at,updated_at")
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(limit),
  ) as Omit<DocumentRow, "content">[];
}

/** Which version of each document there is now, and whether it may be used. */
export async function findDocumentHeads(workspaceId: string, ids: string[]): Promise<Pick<DocumentRow, "id" | "version" | "valid_from" | "valid_until">[]> {
  return ids.length ? (check(await documents().select("id,version,valid_from,valid_until").eq("workspace_id", workspaceId).in("id", ids)) as Pick<DocumentRow, "id" | "version" | "valid_from" | "valid_until">[]) : [];
}

/** The first part of every document: enough to tell whether a text is there already. */
export async function listFirstParts(workspaceId: string, limit: number): Promise<Pick<KnowledgeRow, "document_id" | "body">[]> {
  return check(await items().select("document_id,body").eq("workspace_id", workspaceId).eq("kind", "document").eq("position", 0).limit(limit)) as Pick<KnowledgeRow, "document_id" | "body">[];
}

export async function countDocuments(workspaceId: string): Promise<number> {
  return checkCount(await documents().select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId));
}

export async function findDocument(workspaceId: string, id: string): Promise<DocumentRow | null> {
  return check(await documents().select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle()) as DocumentRow | null;
}

/** The document and its parts, in one transaction (SQL function in migration 0009). Null when it changed since `p_version`. */
export async function saveDocumentRow(args: {
  p_workspace: string; p_id: string | null; p_version: number | null; p_title: string; p_content: string; p_source_ref: string | null;
  p_valid_from: string | null; p_valid_until: string | null; p_actor: string; p_parts: { position: number; body: string; terms: string[] }[];
}): Promise<DocumentRow | null> {
  return (check(await db().rpc("save_knowledge_document", args)) as DocumentRow[])[0] ?? null;
}

/** Its parts go with it. */
export async function deleteKnowledgeDocument(workspaceId: string, id: string): Promise<boolean> {
  return (check(await documents().delete().eq("workspace_id", workspaceId).eq("id", id).select("id")) as { id: string }[]).length > 0;
}

import type { MemoryRow } from "@/shared/types";
import { check, checkCount, db } from "./db";

/** The workspace_memories table (migration 0009): notes a person chose to keep. Every read is inside one workspace. */

const table = () => db().from("workspace_memories");
const current = () => `expires_at.is.null,expires_at.gt.${new Date().toISOString()}`;

export async function listMemoryRows(workspaceId: string, limit: number): Promise<MemoryRow[]> {
  return check(await table().select("*").eq("workspace_id", workspaceId).or(current()).order("created_at", { ascending: false }).limit(limit)) as MemoryRow[];
}

export async function countMemories(workspaceId: string): Promise<number> {
  return checkCount(await table().select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).or(current()));
}

export async function insertMemory(m: Pick<MemoryRow, "workspace_id" | "text" | "conversation_id" | "created_by" | "expires_at">): Promise<MemoryRow> {
  return check(await table().insert(m).select("*").single()) as MemoryRow;
}

export async function deleteMemory(workspaceId: string, id: string): Promise<boolean> {
  return (check(await table().delete().eq("workspace_id", workspaceId).eq("id", id).select("id")) as { id: string }[]).length > 0;
}

/** Notes past their date are not used any more; this removes them. */
export async function purgeExpiredMemories() {
  check(await table().delete().lt("expires_at", new Date().toISOString()));
}

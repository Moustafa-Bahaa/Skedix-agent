import { log } from "@/shared/log";
import type { Role } from "@/shared/types";
import { check, db } from "./db";

/** The people of a workspace, with the emails Supabase Auth has for them. */

export interface Member {
  id: string;
  role: Role;
  /** Null when it could not be read: the person is still a member. */
  email: string | null;
  joinedAt: string;
}

const CACHE_MS = 10 * 60_000;
const emails = new Map<string, { email: string | null; until: number }>();

async function emailOf(userId: string): Promise<string | null> {
  const hit = emails.get(userId);
  if (hit && hit.until > Date.now()) return hit.email;
  const { data, error } = await db().auth.admin.getUserById(userId);
  if (error) return hit?.email ?? null; // asked again next time
  const email = data.user?.email ?? null;
  emails.set(userId, { email, until: Date.now() + CACHE_MS });
  return email;
}

export async function listMembers(workspaceId: string): Promise<Member[]> {
  const rows = check(await db().from("workspace_members").select("user_id, role, created_at").eq("workspace_id", workspaceId).order("created_at").limit(100)) as {
    user_id: string; role: Role; created_at: string;
  }[];
  return Promise.all(
    rows.map(async (r) => ({ id: r.user_id, role: r.role, joinedAt: r.created_at, email: await emailOf(r.user_id).catch((err) => (log.error("[members] email not read:", err), null)) })),
  );
}

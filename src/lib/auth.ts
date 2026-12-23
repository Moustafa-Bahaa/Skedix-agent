import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { AppError, publicError } from "@/shared/errors";
import type { Role, WorkspaceRow } from "@/shared/types";
import { listMyWorkspaces } from "./db";
import { authClient } from "./supabase/server";

export const WORKSPACE_COOKIE = "skx_ws";

export interface SessionUser {
  id: string;
  email: string | null;
}

export interface Ctx {
  user: SessionUser;
  ws: WorkspaceRow;
  role: Role;
  workspaces: (WorkspaceRow & { role: Role })[];
}

export async function currentUser(): Promise<SessionUser | null> {
  const sb = await authClient();
  const { data } = await sb.auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
}

/** The workspace picked in the switcher (cookie), else the person's first one. */
async function resolve(user: SessionUser): Promise<Ctx | null> {
  const workspaces = await listMyWorkspaces(user.id);
  if (!workspaces.length) return null;
  const wanted = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const ws = workspaces.find((w) => w.id === wanted) ?? workspaces[0];
  return { user, ws, role: ws.role, workspaces };
}

/** For pages: sends the person to sign in, or to create a workspace first. */
export async function requirePage(): Promise<Ctx> {
  const user = await currentUser();
  if (!user) redirect("/login");
  const ctx = await resolve(user);
  if (!ctx) redirect("/onboarding");
  return ctx;
}

/** For API routes: 401 without a session, 403 without a workspace or the needed role. */
export async function requireApi(opts: { admin?: boolean } = {}): Promise<Ctx> {
  const user = await currentUser();
  if (!user) throw new AppError(401, "Sign in first");
  const ctx = await resolve(user);
  if (!ctx) throw new AppError(403, "No workspace");
  if (opts.admin && ctx.role === "member") throw new AppError(403, "Only the owner or an admin can do this");
  return ctx;
}

/** Turns thrown errors into JSON responses with the right status. */
export function apiError(err: unknown) {
  const { status, message } = publicError(err, "api");
  return NextResponse.json({ error: message }, { status });
}

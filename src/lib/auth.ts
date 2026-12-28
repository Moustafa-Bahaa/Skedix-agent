import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { AppError, publicError } from "@/shared/errors";
import { traceWorkspace } from "@/shared/log";
import type { Role, WorkspaceRow } from "@/shared/types";
import { listMyWorkspaces } from "./db";
import { authClient } from "./supabase/server";

export const WORKSPACE_COOKIE = "skx_ws";

export interface SessionUser {
  id: string;
  email: string | null;
  /** They proved that the email is theirs. */
  confirmed?: boolean;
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
  return data.user ? { id: data.user.id, email: data.user.email ?? null, confirmed: Boolean(data.user.email_confirmed_at) } : null;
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
  if (!user) throw new AppError(401, "Sign in first", "sign_in_required");
  const ctx = await resolve(user);
  if (!ctx) throw new AppError(403, "No workspace", "no_workspace");
  if (opts.admin && ctx.role === "member") throw new AppError(403, "Only the owner or an admin can do this", "admin_required");
  traceWorkspace(ctx.ws.id);
  return ctx;
}

/** The request's JSON, checked. 400 with the first problem when it doesn't fit. */
export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (parsed.success) return parsed.data;
  const i = parsed.error.issues[0];
  throw new AppError(400, `${i.path.join(".") || "body"}: ${i.message}`);
}

/** Turns thrown errors into JSON: `error` in words, `code` that never changes (shared/errors.ts), and what the words name. */
export function apiError(err: unknown) {
  const { status, message, code, params } = publicError(err, "api");
  return NextResponse.json({ error: message, code, ...(params ? { params } : {}) }, { status });
}

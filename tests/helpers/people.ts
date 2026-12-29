import { NextRequest } from "next/server";
import type { WorkspaceRow } from "../../src/shared/types";
import { minutesAgo, world } from "./world";

/**
 * People who sign in and use the real routes: the session is the only thing pretended, so who may
 * do what is decided by the same code as in production. A test file mocks two modules with it:
 *   vi.mock("next/headers", () => import("./helpers/people").then((m) => m.headersMock));
 *   vi.mock("../src/lib/supabase/server", () => import("./helpers/people").then((m) => m.sessionMock));
 */
const session = { user: "", workspace: "", state: "" };
export const headersMock = {
  cookies: async () => ({ get: (n: string) => (n === "skx_ws" && session.workspace ? { value: session.workspace } : undefined), getAll: () => [], set: () => {} }),
};
export const sessionMock = { authClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.user ? { id: session.user, email: null } : null } }) } }) };

export interface Person { id: string; ws: WorkspaceRow }
let n = 0;
export const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

export async function person(ws: WorkspaceRow, role: "owner" | "admin" | "member" = "owner"): Promise<Person> {
  const id = newId();
  await world.insert("workspace_members", { workspace_id: ws.id, user_id: id, role, created_at: minutesAgo(9) });
  return { id, ws };
}
export const workspace = async (slug: string) => (await world.insert("workspaces", { slug, name: slug, brand: {}, auto_reply_enabled: false })) as unknown as WorkspaceRow;

/** Signs in and works in a workspace. The session is read when a request starts, so calls of different people may overlap after that. */
export function as<T>(p: Person | null, run: () => Promise<T>): Promise<T> {
  Object.assign(session, { user: p?.id ?? "", workspace: p?.ws.id ?? "" });
  return run();
}
const post = (body: object, method = "POST") => new NextRequest("http://x.test/api", { method, body: JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever a route answers
export type Answer = { status: number; body: any };
const read = async (r: Response): Promise<Answer> => ({ status: r.status, body: await r.json().catch(() => null) });

/** One after another up to the point where the session was read; what comes after runs at the same time. */
let turn: Promise<unknown> = Promise.resolve();
function request(p: Person, run: () => Promise<Response>): Promise<Answer> {
  let started: Promise<Response> | undefined;
  turn = turn.then(async () => {
    started = as(p, run);
    started.catch(() => {});
    await new Promise((r) => setTimeout(r, 12)); // long enough for the session and the membership to be read
  });
  return turn.then(() => started!).then(read);
}

const route = {
  conversation: () => import("../../src/app/api/conversations/[id]/route"),
  bulk: () => import("../../src/app/api/conversations/bulk/route"),
  approval: () => import("../../src/app/api/approvals/[id]/route"),
  channel: () => import("../../src/app/api/channels/[id]/route"),
  callback: () => import("../../src/app/api/channels/callback/route"),
};
export const act = (p: Person, id: string, body: object) => request(p, async () => (await route.conversation()).POST(post(body), at(id)));
export const bulk = (p: Person, body: object) => request(p, async () => (await route.bulk()).POST(post(body)));
export const decide = (p: Person, id: string, body: object) => request(p, async () => (await route.approval()).POST(post(body), at(id)));
export const disconnect = (p: Person, channelId: string) => request(p, async () => (await route.channel()).DELETE(post({}, "DELETE"), at(channelId)));

/** Goes through Meta's login, which gives out `token` for the page. Returns what the person is told. */
export async function connect(p: Person, token: string): Promise<{ connected: number; error: string | null; code: string | null }> {
  world.pageToken = token;
  const req = new NextRequest("http://x.test/api/channels/callback?state=s&code=c", { headers: { cookie: `skx_fb_state=s.${p.ws.id}` } });
  const res = await as(p, async () => (await route.callback()).GET(req));
  const q = new URL(res.headers.get("location")!).searchParams;
  return { connected: Number(q.get("connected") ?? 0), error: q.get("error"), code: q.get("code") };
}

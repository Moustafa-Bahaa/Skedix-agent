import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { newWorld, world } from "./helpers/world";

const me = { id: "", email: "" as string | null, confirmed: true };
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));
vi.mock("../src/lib/supabase/server", () => ({
  authClient: async () => ({ auth: { getUser: async () => ({ data: { user: me.id ? { id: me.id, email: me.email, email_confirmed_at: me.confirmed ? "2026-01-01" : null } : null } }) } }),
}));

const NEW = "00000000-0000-4000-8000-0000000000c1";
let n = 0;
/** The settings are read once, so each case loads the code anew. */
async function create(settings: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries({ SIGNUPS_OPEN: "", SIGNUPS_ALLOWED: "", ...settings })) vi.stubEnv(k, v);
  const { POST } = await import("../src/app/api/workspaces/route");
  const res = await POST(new NextRequest("http://x/api/workspaces", { method: "POST", body: JSON.stringify({ name: "New", slug: `new-${++n}` }) }));
  return [res.status, (await res.json()).code];
}
beforeEach(async () => {
  await newWorld();
  Object.assign(me, { id: NEW, email: "new@example.com", confirmed: true });
});

describe("until launch", () => {
  it("nobody new can start a workspace, and nothing has to be set for that", async () => {
    expect(await create({})).toEqual([403, "signups_closed"]);
    expect(await create({ SIGNUPS_OPEN: "false" })).toEqual([403, "signups_closed"]);
    expect(await world.rows("workspaces")).toHaveLength(0);
  });

  it("whoever is here already keeps working, and may add a workspace for another client", async () => {
    const ws = await world.insert("workspaces", { slug: "mine", name: "Mine", brand: {}, auto_reply_enabled: false });
    await world.insert("workspace_members", { workspace_id: ws.id, user_id: NEW, role: "owner" });
    expect(await create({})).toEqual([200, undefined]);
  });

  it("someone on the list may, once the email is confirmed", async () => {
    const list = { SIGNUPS_ALLOWED: "a@example.com, New@Example.com" };
    me.confirmed = false;
    expect(await create(list)).toEqual([403, "signups_closed"]);
    me.confirmed = true;
    expect(await create(list)).toEqual([200, undefined]);
    Object.assign(me, { id: NEW.replace("c1", "c2"), email: "other@example.com" });
    expect(await create(list)).toEqual([403, "signups_closed"]);
  });

  it("and one setting opens it again", async () => {
    expect(await create({ SIGNUPS_OPEN: "true" })).toEqual([200, undefined]);
  });

  it("the pages the platforms review stay open to everyone", async () => {
    const { isPublicPath } = await import("../src/proxy");
    for (const p of ["/", "/privacy", "/terms", "/data-deletion", "/login", "/signup", "/robots.txt"]) expect(isPublicPath(p), p).toBe(true);
  });
});

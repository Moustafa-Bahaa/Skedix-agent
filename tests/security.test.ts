import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newWorld } from "./helpers/world";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }) }));
vi.mock("../src/lib/supabase/server", () => ({ authClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));

import { readdirSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import nextConfig from "../next.config";
import { GET as verify, POST as webhook } from "../src/app/api/webhooks/meta/route";
import { isCronAuthorized } from "../src/lib/cron-auth";
import { sameText } from "../src/lib/crypto";
import { verifySignature } from "../src/lib/meta/webhook";
import { isPublicPath } from "../src/proxy";
import { localPath } from "../src/shared/text";

beforeEach(async () => {
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
});

/** Routes that check something other than a session: a signature, a secret, or nothing because they are open to all. */
const OWN_DOOR = ["health", "waitlist", "webhooks/meta", "telegram/webhook", "cron/daily", "cron/sync"];
const API = path.join(process.cwd(), "src/app/api");
const routes = (readdirSync(API, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts")).map((f) => f.split(path.sep).slice(0, -1).join("/"));

describe("without signing in", () => {
  it("every route that isn't a door of its own answers 401, whatever is sent", async () => {
    const closed = routes.filter((r) => !OWN_DOOR.includes(r));
    expect(closed.length).toBeGreaterThan(24);
    for (const r of closed) {
      expect(isPublicPath(`/api/${r}`), r).toBe(false);
      const mod = (await import(/* @vite-ignore */ path.join(API, r, "route.ts"))) as Record<string, (req: NextRequest, ctx: object) => Promise<Response>>;
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => mod[m])) {
        const res = await mod[method](new NextRequest(`http://x/api/${r}`, { method, ...(method === "GET" ? {} : { body: "{}" }) }), { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" }) });
        // The login's way back answers with a page, not a status.
        if (r === "channels/callback") expect(res.headers.get("location"), r).toContain("error=");
        else expect(res.status, `${method} ${r}`).toBe(401);
      }
    }
  }, 60_000);

  it("the scheduler's routes want their secret, and an unset one opens nothing", async () => {
    for (const r of ["cron/daily", "cron/sync"]) {
      const { GET } = await import(/* @vite-ignore */ path.join(API, r, "route.ts"));
      for (const authorization of ["", "Bearer ", "Bearer wrong", "cron"]) expect((await GET(new NextRequest(`http://x/api/${r}`, { headers: { authorization } }))).status).toBe(401);
    }
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
    expect(sameText("", "")).toBe(false);
  });
});

describe("the webhook's signature", () => {
  const body = '{"object":"page"}';
  const good = createHmac("sha256", "secret").update(body).digest("hex");
  it("is refused quietly when it isn't one, instead of failing", async () => {
    expect(verifySignature(body, `sha256=${good}`, "secret")).toBe(true);
    for (const h of [null, "", "sha256=", good, `sha256=${"z".repeat(64)}`, `sha256=${good.slice(0, 63)}`, `sha256=${"ف".repeat(64)}`, `sha256=${good}00`]) expect(verifySignature(body, h, "secret"), String(h)).toBe(false);
    expect((await webhook(new NextRequest("http://x", { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${"z".repeat(64)}` } }))).status).toBe(401);
  });
  it("covers every byte, and the handshake wants our own word", async () => {
    expect(verifySignature(`${body} `, `sha256=${good}`, "secret")).toBe(false);
    const ask = (t: string) => verify(new NextRequest(`http://x/api?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=77`));
    expect(await (await ask("verify")).text()).toBe("77");
    expect((await ask("")).status).toBe(403);
    expect((await ask("verif")).status).toBe(403);
  });
});

describe("after signing in", () => {
  it("only a page of ours can be next", () => {
    for (const t of ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "/\n//evil.test", "\\/evil.test", "javascript:alert(1)", "", null, undefined]) expect(localPath(t), String(t)).toBe("/inbox");
    for (const t of ["/inbox?c=1&t=all", "/agent?s=approvals#x"]) expect(localPath(t)).toBe(t);
  });
});

it("every page tells browsers not to frame it, guess at it, or leak it", async () => {
  const [{ source, headers }] = await nextConfig.headers!();
  expect(source).toBe("/:path*");
  expect(Object.fromEntries(headers.map((h) => [h.key, h.value]))).toMatchObject({ "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": expect.stringContaining("frame-ancestors 'none'") });
});

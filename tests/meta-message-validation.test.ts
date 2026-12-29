import { createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));

import { NextRequest } from "next/server";
import { POST } from "../src/app/api/webhooks/meta/route";

const now = () => Date.now();
const good = (mid: string) => ({ sender: { id: "CONTACT" }, recipient: { id: "ACC" }, timestamp: now(), message: { mid, text: "synthetic test message" } });
async function post(object: "page" | "instagram", items: object[]) {
  const body = JSON.stringify({ object, entry: [{ id: "ACC", messaging: items }] });
  const signature = createHmac("sha256", "secret").update(body).digest("hex");
  const res = await POST(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${signature}` } }));
  await Promise.all(pending.splice(0));
  return res;
}

beforeEach(async () => {
  pending.length = 0;
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation(() => {});
  await newWorld();
});

for (const [object, platform] of [["page", "facebook"], ["instagram", "instagram"]] as const) {
  it(`${platform}: rejects unsafe signed messages without invoking the agent, even when enabled`, async () => {
    await world.setup({ platform, auto: true });
    const invalid = [
      { ...good("missing-time"), timestamp: undefined },
      { ...good("seconds"), timestamp: Math.floor(now() / 1000) },
      { ...good("future"), timestamp: now() + 172800000 },
      { ...good("wrong-recipient"), recipient: { id: "OTHER" } },
      { ...good("both-account"), sender: { id: "ACC" } },
      { ...good("bad-echo"), message: { ...good("bad-echo").message, is_echo: true } },
    ];
    const response = await post(object, invalid);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: 0 });
    for (const table of ["conversations", "messages", "drafts", "agent_executions"]) expect(await world.rows(table)).toHaveLength(0);
    expect(world.modelCalls).toBe(0);
    expect(world.sent).toHaveLength(0);
    expect(world.hidden).toHaveLength(0);
    const rejected = await world.rows("inbound_events");
    expect(rejected.length).toBeGreaterThan(0);
    for (const event of rejected) expect(event).toMatchObject({ status: "rejected", raw: null });
    expect(rejected.some((event) => event.external_id === "wrong-recipient")).toBe(false);
  });
}

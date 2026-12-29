import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newWorld, world } from "./helpers/world";

vi.mock("../src/lib/llm", () => import("./helpers/world").then((m) => m.llmMock));
const pending: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => Promise<unknown>) => void pending.push(fn()) }));

import { NextRequest } from "next/server";
import { POST } from "../src/app/api/webhooks/meta/route";
import { readWebhook, webhookDiagnostics } from "../src/lib/meta/webhook";

const AT = 1765400000;
const MID = "private-message-id-fixture";
const CONTACT = "private-contact-fixture";
const TEXT = "private customer words fixture";
const item = (extra: Record<string, unknown> = {}) => ({ sender: { id: CONTACT }, recipient: { id: "ACC" }, timestamp: String(AT), message: { mid: MID, text: TEXT }, ...extra });
const changes = (value: unknown, account = "ACC") => ({ object: "instagram", entry: [{ id: account, changes: [{ field: "messages", value }] }] });
const messaging = (value: unknown, account = "ACC", object = "instagram") => ({ object, entry: [{ id: account, messaging: [value] }] });
const live = () => messaging(item({ timestamp: AT * 1000 }));
// Exact displayed Meta fixture; entry.id was not visible. Test both plausible wrappers separately.
const fixture = { sender: { id: "12334" }, recipient: { id: "23245" }, timestamp: "1527459824", message: { mid: "random_mid", text: "random_text" } };
const parse = (payload: unknown) => { const d = webhookDiagnostics(); return { ...readWebhook(payload, d), d }; };
const logs: Record<string, unknown>[] = [];
const summary = (event = "intake summary") => logs.filter((l) => l.area === "webhook" && l.event === event).at(-1);
const noPrivateLogs = (...extra: string[]) => {
  for (const never of [MID, CONTACT, TEXT, ...extra]) expect(JSON.stringify(logs)).not.toContain(never);
};
async function post(payload: unknown, good = true) {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const signature = createHmac("sha256", good ? "secret" : "wrong").update(raw).digest("hex");
  const res = await POST(new NextRequest("http://x/api/webhooks/meta", { method: "POST", body: raw, headers: { "x-hub-signature-256": `sha256=${signature}` } }));
  await Promise.all(pending.splice(0));
  return res;
}

beforeEach(async () => {
  pending.length = 0;
  logs.length = 0;
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation((s) => { logs.push(JSON.parse(String(s))); });
  await newWorld();
});

describe("Instagram diagnostic-only field/value messages", () => {
  it("validates seconds and milliseconds without creating events; legacy timestamps unchanged", () => {
    const a = parse(changes(item()));
    const b = parse(changes(item({ timestamp: AT * 1000 })));
    expect(a.events).toEqual([]);
    expect(a.invalid).toEqual([]);
    expect(a.d).toMatchObject({ items: 1, recognized: 0, diagnosticOnly: 1, changesMessages: 1, changesSeconds: 1 });
    expect(b.d).toMatchObject({ diagnosticOnly: 1, changesMilliseconds: 1 });
    expect(parse(live()).events[0]).toMatchObject({ type: "message", accountId: "ACC", contactId: CONTACT, messageId: MID, createdAt: new Date(AT * 1000).toISOString() });
  });
  it("separates invalid time, invalid account and malformed messages", () => {
    for (const timestamp of [undefined, "bad", true, "123", "9999999999999"]) expect(parse(changes(item({ timestamp }))).d).toMatchObject({ invalid: 1, invalidTime: 1, diagnosticOnly: 0 });
    for (const value of [item({ recipient: { id: "other" } }), item({ sender: { id: "ACC" } }), item({ message: { mid: MID, text: TEXT, is_echo: true } })]) expect(parse(changes(value)).d).toMatchObject({ invalid: 1, invalidAccount: 1 });
    expect(parse(changes(item({ message: { text: TEXT } }))).d).toMatchObject({ invalid: 1, invalidTime: 0, invalidAccount: 0 });
  });
  it("counts unsupported notifications once; nested self replies are not discarded", () => {
    for (const value of [{ read: { mid: MID } }, { reaction: { mid: MID } }, ...["is_deleted", "is_replay", "is_self", "is_unsupported"].map((flag) => item({ message: { mid: MID, text: TEXT, [flag]: true } })), item({ message: { admin_text: TEXT } })]) {
      const a = parse(changes(value));
      expect(a.events).toEqual([]);
      expect(a.d).toMatchObject({ recognized: 0, unsupported: 1, ignored: 0, invalid: 0, diagnosticOnly: 0 });
    }
    const self = item({ message: { mid: MID, text: TEXT, reply_to: { is_self_reply: true } } });
    expect(parse(changes(self)).d.diagnosticOnly).toBe(1);
    expect(parse(messaging({ ...self, timestamp: AT * 1000 })).events).toHaveLength(1);
  });
  it("recognizes the exact Dashboard fixture even when entry id is not the recipient", () => {
    expect(parse(changes(fixture, "0")).d).toMatchObject({ changesMessages: 1, invalidAccount: 1, invalid: 1 });
    expect(parse(changes(fixture, "23245")).d).toMatchObject({ changesMessages: 1, diagnosticOnly: 1, changesSeconds: 1 });
    expect(parse(changes(fixture, "23245")).events).toEqual([]);
  });
  it("separates platform, comments, messaging and unsupported standby/unknown arrays", () => {
    const d = parse({ object: "instagram", entry: [{ id: "ACC", changes: [{ field: "messages", value: item() }, { field: "comments", value: { id: "c", text: "x", from: { id: CONTACT }, media: { id: "p" } } }], messaging: [item({ timestamp: AT * 1000 }), { read: {} }], standby: [item()], future_field: [item()] }] }).d;
    expect(d).toMatchObject({ items: 6, instagramComments: 1, instagramMessages: 3, changesMessages: 1, recognized: 2, diagnosticOnly: 1, unsupported: 3, standby: 1, otherArrayItems: 1 });
    expect(d.items).toBe(d.recognized + d.invalid + d.ignored + d.unsupported + d.diagnosticOnly);
    expect(parse(messaging(item({ timestamp: AT * 1000 }), "ACC", "page")).d).toMatchObject({ facebookMessages: 1, instagramMessages: 0 });
    expect(parse({ object: "page", entry: [{ id: "ACC", changes: [{ field: "feed", value: { item: "comment", verb: "add" } }] }] }).d.facebookComments).toBe(1);
    expect(parse({ object: "other", entry: [] }).d.unknownObject).toBe(1);
    expect(parse({ object: "instagram", entry: [{ changes: [{ field: "messages", value: item() }] }] }).d).toMatchObject({ missingAccount: 1, invalidAccount: 1 });
  });
});

describe("signed intake", () => {
  it("never queries or stores diagnostic messages even for a connected account; unknown legacy accounts skip", async () => {
    await world.setup({ platform: "instagram", auto: false });
    const dbCalls = world.dbCalls;
    for (const payload of [changes(item()), changes(fixture, "0"), changes(fixture, "23245")]) {
      const res = await post(payload);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: 0 });
    }
    expect(world.dbCalls).toBe(dbCalls);
    const unknown = "unknown-synthetic-account";
    expect((await post(messaging(item({ recipient: { id: unknown }, timestamp: AT * 1000 }), unknown))).status).toBe(200);
    expect(summary()).toMatchObject({ recognized: 1, unknownAccount: 1, stored: 0, dispatchScheduled: 0 });
    for (const table of ["inbound_events", "messages", "conversations", "drafts"]) expect(await world.rows(table)).toHaveLength(0);
    expect(world.modelCalls).toBe(0);
    expect(world.sent).toHaveLength(0);
    expect(world.hidden).toHaveLength(0);
    noPrivateLogs(unknown, "random_mid", "random_text");
  });
  it("mixed envelopes and retries store the documented message once", async () => {
    await world.setup({ platform: "instagram", auto: false });
    expect((await post(changes(item()))).status).toBe(200);
    expect(summary()).toMatchObject({ diagnosticOnly: 1, stored: 0 });
    expect((await post(live())).status).toBe(200);
    expect(summary()).toMatchObject({ stored: 1, dispatchScheduled: 1 });
    const calls = world.modelCalls;
    expect((await post(live())).status).toBe(200);
    expect(summary()).toMatchObject({ duplicate: 1, stored: 0, dispatchScheduled: 0 });
    expect((await post(changes(item()))).status).toBe(200);
    expect((await world.rows("inbound_events")).filter((r) => r.external_id === MID)).toHaveLength(1);
    expect((await world.rows("messages")).filter((r) => r.external_id === MID)).toHaveLength(1);
    expect(world.modelCalls).toBe(calls);
    expect(world.sent).toHaveLength(0);
  });
  it("preserves status codes, logs only safe failure metadata and retries storage", async () => {
    await world.setup({ platform: "instagram", auto: false });
    expect((await post(live(), false)).status).toBe(401);
    expect(summary("signature rejected")).toBeUndefined();
    expect((await post("not-json")).status).toBe(400);
    expect(summary("invalid JSON")).toMatchObject({ level: "error" });
    world.dbFault = (r) => r.method === "POST" && r.path === "inbound_events" ? "42501" : false;
    expect((await post(live())).status).toBe(500);
    expect(summary()).toMatchObject({ level: "error", storageFailed: 1, storageErrorKind: "database", storageErrorCode: "42501", stored: 0, dispatchScheduled: 0 });
    expect(world.modelCalls).toBe(0);
    world.dbFault = null;
    expect((await post(live())).status).toBe(200);
    expect((await world.rows("messages")).filter((r) => r.external_id === MID)).toHaveLength(1);
    noPrivateLogs();
  });
});

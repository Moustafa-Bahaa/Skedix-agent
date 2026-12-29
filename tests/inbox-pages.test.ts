import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { minutesAgo, newWorld, world } from "./helpers/world";

let me: { user: { id: string; email: null }; ws: WorkspaceRow; role: "owner"; workspaces: [] };
vi.mock("../src/lib/auth", async (orig) => ({ ...(await orig<object>()), requireApi: async () => me }));

import { append, merge } from "../src/app/(app)/inbox/merge";
import { GET } from "../src/app/api/conversations/route";
import { type InboxPage, inboxPage, inboxQuery, type InboxRow, placeOf } from "../src/modules/inbox/list";
import type { WorkspaceRow } from "../src/shared/types";

const ME = "00000000-0000-4000-8000-000000000001";
const row = (id: string, at: string): InboxRow => ({ id, at, name: id, platform: "facebook", kind: "comment", text: "", deleted: false, category: null, state: "needs_reply", open: true, unread: false, important: false, assignedTo: null });

describe("the pages of the inbox", () => {
  beforeEach(newWorld);

  async function many(n: number) {
    const { ws, ch } = await world.setup({ auto: false });
    me = { user: { id: ME, email: null }, ws, role: "owner", workspaces: [] };
    // Every ten share a moment, so a page ends in the middle of a tie.
    const rows = Array.from({ length: n }, (_, i) => ({
      workspace_id: ws.id, channel_id: ch.id, platform: i % 3 ? "facebook" : "instagram", kind: "comment", thread_key: `t${i}`, contact_name: `شخص ${i}`, status: i % 4 ? "needs_owner" : "done",
      last_message_at: `2026-12-01T10:${String(59 - Math.floor(i / 10)).padStart(2, "0")}:00.123456+00:00`, last_message_text: `رسالة ${i}`,
    }));
    for (const r of rows) await world.insert("conversations", r);
    return { ws, ch };
  }
  const call = async (q: string) => {
    const res = await GET(new NextRequest(`http://x.test/api/conversations?${q}`));
    return { status: res.status, body: (await res.json()) as InboxPage };
  };
  const cursor = (p: InboxPage) => encodeURIComponent(`${p.rows.at(-1)!.at}_${p.rows.at(-1)!.id}`);

  it("give every conversation once, in one order, with ties and with newcomers in between", async () => {
    const { ws, ch } = await many(125);
    let page = await inboxPage(ws, ME, inboxQuery({ t: "all" }));
    let shown = page.rows;
    for (let n = 0; page.more; n++) {
      await world.conversation(ws, ch, { at: minutesAgo(1), key: `late-${n}` });
      const next = await call(`t=all&after=${cursor({ rows: shown, more: true })}`);
      expect(next.status).toBe(200);
      page = next.body;
      shown = append(shown, page.rows);
    }
    expect(shown).toHaveLength(125);
    expect(new Set(shown.map((r) => r.id)).size).toBe(125);
    const newest = await inboxPage(ws, ME, inboxQuery({ t: "all" }));
    const all = merge(newest.rows, shown);
    expect(all).toHaveLength(127); // the two that came meanwhile, and nobody lost
    expect(all.map((r) => r.at)).toEqual([...all.map((r) => r.at)].sort().reverse());
  });

  it("keep the filters, and never cross into another workspace", async () => {
    await many(125);
    const q = { t: "wait", p: "facebook", q: "رسالة" };
    const first = await inboxPage(me.ws, ME, inboxQuery(q));
    const next = await call(`${new URLSearchParams(q)}&after=${cursor(first)}`);
    const got = [...first.rows, ...next.body.rows];
    expect(got).toHaveLength(Array.from({ length: 125 }, (_, i) => i).filter((i) => i % 3 && i % 4).length);
    expect(got.every((r) => r.platform === "facebook" && r.open)).toBe(true);
    me = { ...me, ws: { ...me.ws, id: "00000000-0000-4000-8000-0000000000ff" } };
    expect((await call(`t=all&after=${cursor(first)}`)).body).toEqual({ rows: [], more: false });
  });

  it("refuse a place that isn't one", async () => {
    await many(1);
    for (const bad of ["", "x", "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z_1", `2026-12-01T10:00:00Z),id.neq.(_${ME}`, `2026-99-99T10:00:00Z_${ME}`]) {
      expect((await call(`t=all&after=${encodeURIComponent(bad)}`)).status, bad).toBe(400);
      expect(placeOf(bad)).toBeNull();
    }
  });
});

describe("the list on screen while it is read again", () => {
  const [a, b, c, d, e] = ["5", "4", "3", "2", "1"].map((m, i) => row("abcde"[i], `2026-12-01T10:0${m}:00.000000+00:00`));
  const ids = (rows: InboxRow[]) => rows.map((r) => r.id).join("");
  it("keeps the older ones, and those that newcomers pushed off the page", () => {
    const x = row("x", "2026-12-01T10:09:00Z");
    expect(ids(merge([x, a], append([a, b], [c, d])))).toBe("xabcd");
  });
  it("drops one that left the newest page, and takes the new word on one that moved", () => {
    expect(ids(merge([a, c], [a, b, c, d]))).toBe("acd");
    const up = { ...d, at: "2026-12-01T10:08:00Z", text: "new" };
    const out = merge([up, a, b], [a, b, c, d, e]);
    expect(ids(out)).toBe("dabce");
    expect(out[0].text).toBe("new");
  });
  it("tells apart moments that differ by less than a millisecond", () => {
    const early = row("z", "2026-12-01T10:00:00.123100+00:00");
    const late = row("y", "2026-12-01T10:00:00.123900+00:00");
    expect(ids(append([late], [early]))).toBe("yz");
    expect(ids(append([early], [late]))).toBe("yz");
  });
  it("an empty page means that nothing is left", () => expect(merge([], [a])).toEqual([]));
});

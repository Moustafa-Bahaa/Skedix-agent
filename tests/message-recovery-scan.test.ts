import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Inbox, type Said } from "./helpers/inbox";
import { newWorld, world } from "./helpers/world";
import { meta } from "../src/lib/meta";
import { NO_TEXT } from "../src/lib/meta/message-recovery";
import { newScan, readState, runScan, ScanError, type ScanDoor, type ScanState } from "../src/modules/recovery/scan";
import type { ChannelRow } from "../src/shared/types";

/** The findings S1 to S7 on reading a page's chats, against an inbox that changes while it is read. No database. */

const T0 = Date.parse("2026-12-20T12:00:00.000Z");
const at = (minAgo: number, s = 0) => new Date(T0 - minAgo * 60_000 + s * 1000).toISOString();
const WINDOW = { since: at(24 * 60), until: at(15) };
const said = (id: string, minAgo: number, o: Partial<Said> = {}): Said => ({ id, at: at(minAgo), ...o });

let inbox: Inbox;
let ch: ChannelRow;
type Taken = Parameters<ScanDoor["take"]>[0];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  await newWorld();
  ch = (await world.setup({ platform: "instagram" })).ch;
  world.inbox = inbox = new Inbox();
});
afterEach(() => vi.useRealTimers());

/** Sleeping moves the clock instead of waiting. */
const sleep = async (ms: number) => void vi.setSystemTime(Date.now() + ms);
async function scan(o: { gaps?: Record<string, string>; budgetMs?: number; excluded?: string[]; state?: ScanState; window?: typeof WINDOW } = {}) {
  const taken = new Map<string, Taken>();
  const unreadable: string[] = [];
  const state = o.state ?? newScan();
  const door: ScanDoor = {
    chatPage: (a, l) => meta.chatPage(ch, a, l), readChat: (i, w) => meta.readChat(ch, i, w), chatIds: (i, a, l) => meta.chatIds(ch, i, a, l),
    excluded: async (p) => new Set(p.filter((x) => o.excluded?.includes(x))),
    take: async (c) => { taken.set(c.person, c); return {}; },
    unreadable: async (s) => void unreadable.push(s),
  };
  const end = await runScan(door, o.window ?? WINDOW, o.gaps ?? {}, state, Date.now() + (o.budgetMs ?? 3_600_000), sleep).catch((e) => e as Error);
  return { end, taken, unreadable, state, ids: [...taken.values()].flatMap((c) => c.read.messages.map((m) => m.id)).sort() };
}
/** `n` quiet chats, all older than the window. */
const quiet = (n: number, from = 0) => { for (let i = from; i < from + n; i++) inbox.add(`old${i}`, [said(`o${i}`, 60 * 24 * 3 + i)]); };

describe("S1: the inbox changes while it is read", () => {
  it("a chat that is pushed past us, or that moves to the top, is found in the next round, at whatever moment it moves", async () => {
    for (const order of ["newest", "shuffled", "oldest"] as const) for (let moment = 1; moment <= 4; moment++) {
      world.inbox = inbox = new Inbox();
      inbox.order = order;
      quiet(120);
      for (let i = 0; i < 8; i++) inbox.add(`p${i}`, [said(`m${i}`, 60 + i * 30)]);
      inbox.before = (kind, n) => { if (kind === "list" && n === moment) inbox.of("p7").messages.push(said("later", 0)); };
      const r = await scan();
      expect(r.end, `${order} ${moment}`).toBe("calm");
      expect(r.ids, `${order} ${moment}`).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
      expect(r.state.round).toBeGreaterThanOrEqual(2);
    }
  });

  it("an inbox that never comes to rest is not called read", async () => {
    let n = 0;
    inbox.before = (kind) => { if (kind === "list") inbox.add(`x${++n}`, [said(`x${n}`, 100)]); };
    const r = await scan();
    expect(r.end).toBeInstanceOf(ScanError);
    expect((r.end as ScanError).why).toBe("unstable");
  });

  it("two rounds with the same wrong answer look calm: a scan says how far it looked, never that nothing is missing", async () => {
    inbox.add("a", [said("a", 60)]);
    inbox.add("b", [said("b", 60)]);
    inbox.fault = null;
    const b = inbox.chats.pop()!;
    const r = await scan();
    expect([r.end, r.ids]).toEqual(["calm", ["a"]]);
    expect(b.person).toBe("b");
    // Nothing in the outcome claims more than that. What the database makes of it: message-recovery-runtime.test.ts.
    expect(Object.keys(r.state)).toEqual(["v", "round", "after", "listed", "marks", "todo", "seen", "fresh", "counts"]);
  });
});

describe("S2 and S3: where the list ends", () => {
  it("every page is read whatever the order: a recent chat behind hundreds of old ones is found", async () => {
    for (const order of ["newest", "oldest", "shuffled", "as_is"] as const) {
      world.inbox = inbox = new Inbox();
      inbox.order = order;
      quiet(230);
      inbox.add("late", [said("late", 60)]);
      const r = await scan();
      expect([r.end, r.ids], order).toEqual(["calm", ["late"]]);
      expect(inbox.asked.list, order).toBeGreaterThanOrEqual(10); // 5 pages, twice
      if (order !== "shuffled") expect(inbox.read).toEqual(["late"]); // the old ones are listed, not opened
    }
  });

  it("exactly full pages: any size from 0 to 101 comes to an end, also when nothing says so", async () => {
    for (const silentEnd of ["none", "honest"] as const) for (const n of [0, 1, 10, 20, 49, 50, 51, 98, 99, 100, 101]) {
      world.inbox = inbox = new Inbox();
      inbox.silentEnd = silentEnd;
      for (let i = 0; i < n; i++) inbox.add(`p${i}`, [said(`m${i}`, 60)]);
      const r = await scan();
      expect([r.end, r.ids.length], `${silentEnd} ${n}`).toEqual(["calm", n]);
    }
  });

  it("an end that can't be told, a list that goes in circles, and one that is too long are said", async () => {
    inbox.silentEnd = "always";
    for (let i = 0; i < 60; i++) inbox.add(`p${i}`, [said(`m${i}`, 60)]);
    expect(((await scan()).end as ScanError).why).toBe("unclear_end");
    const pages = ["A", "B", "A"];
    let n = 0;
    vi.stubGlobal("fetch", async () => Response.json({ data: [], paging: { next: "x", cursors: { after: pages[n++ % 3] } } }));
    expect(((await scan()).end as ScanError).why).toBe("circle");
  });

  it("a long inbox is read over several runs, and what they need in between is plain data without words", async () => {
    inbox.order = "newest";
    quiet(400);
    for (let i = 0; i < 25; i++) inbox.add(`p${i}`, [said(`m${i}`, 60 + i)]);
    let state = newScan();
    const all = new Set<string>();
    let runs = 0;
    for (let end: unknown = "paused"; end === "paused"; runs++) {
      const r = await scan({ state, budgetMs: 30_000 });
      end = r.end;
      r.ids.forEach((x) => all.add(x));
      const kept = JSON.stringify(r.state);
      expect(kept).not.toContain("نص");
      state = readState(JSON.parse(kept))!;
    }
    expect([all.size, runs > 1]).toEqual([25, true]);
  });
});

describe("S4: a chat with more messages than are shown", () => {
  const many = (n: number, stepMin: number) => Array.from({ length: n }, (_, i) => said(`m${i}`, 20 + i * stepMin));
  it("20 or more messages are only a question when the oldest one in sight is still in the window", async () => {
    for (const [n, step, hidden] of [[19, 1, 0], [20, 1, 0], [21, 1, 1], [200, 1, 180], [21, 90, 0], [200, 90, 0]] as const) {
      world.inbox = inbox = new Inbox();
      inbox.add("a", many(n, step));
      const { taken } = await scan();
      const c = taken.get("a")!;
      expect([c.hidden.length, c.gap], `${n} every ${step}`).toEqual([hidden, hidden ? "hidden" : null]);
    }
  });

  it("when even the ids can't be read to the end, something is missing, whatever is known", async () => {
    inbox.add("a", many(1500, 0.5));
    expect((await scan({ window: { since: at(60 * 24 * 6), until: at(15) } })).taken.get("a")).toMatchObject({ gap: "hidden", hidden: [] });
    expect(inbox.asked.ids).toBe(10);
  });

  it("an older message that the platform refuses to show is no deletion: nothing asks for it one by one", async () => {
    inbox.add("a", many(30, 1));
    await scan();
    expect(inbox.asked).toMatchObject({ chat: 1, ids: 1 });
  });
});

describe("S5: one bad message or chat", () => {
  it("photos and unsupported messages are kept as what they are; the rest of the inbox is not held back", async () => {
    inbox.add("photo", [said("p1", 60, { text: null }), said("p2", 50, { raw: { is_unsupported: true, message: "" } })]);
    inbox.add("bad", [said("ok", 60), said("nobody", 50, { raw: { from: {} } }), said("group", 45, { raw: { to: { data: [{ id: "ACC" }, { id: "Z" }] } } }), said("no-time", 40, { raw: { created_time: "yesterday" } })]);
    inbox.add("fine", [said("f", 60)]);
    const { end, taken, ids } = await scan();
    expect(end).toBe("calm");
    expect(ids).toEqual(["f", "ok", "p1", "p2"]);
    expect(taken.get("photo")!.read.messages.map((m) => m.text)).toEqual([NO_TEXT, NO_TEXT]);
    expect(taken.get("bad")).toMatchObject({ gap: "unusable", read: { unusable: 3 } });
    expect([taken.get("photo")!.gap, taken.get("fine")!.gap]).toEqual([null, null]);
  });

  it("the same id twice with other words belongs to nobody", async () => {
    inbox.add("a", [said("x", 60, { text: "1" }), said("x", 60, { text: "2" }), said("x", 60, { text: "1" }), said("y", 50)]);
    expect((await scan()).taken.get("a")).toMatchObject({ gap: "unusable", read: { messages: [{ id: "y" }] } });
  });

  it("a chat that can't be opened is tried again at the end, then named, and the others go on", async () => {
    for (let i = 0; i < 5; i++) inbox.add(`p${i}`, [said(`m${i}`, 60 + i)]);
    let once = 0;
    inbox.fault = (kind, _n, id) => (kind !== "chat" ? null : id === "t_p1" ? { code: 2, message: "try later", status: 500 } : id === "t_p2" && once++ === 0 ? { code: 1, message: "hiccup", status: 500 } : id === "t_p3" ? { code: 100, message: "does not exist" } : null);
    const { end, ids, unreadable } = await scan();
    expect([end, ids, unreadable.sort()]).toEqual(["calm", ["m0", "m2", "m4"], ["p1", "p3"]]);
  });

  it("a group, or a chat whose person nobody can tell, is named by the chat", async () => {
    inbox.add("a", [said("a", 60)], { people: ["a", "b"] });
    inbox.add("c", [said("c", 60, { raw: { from: {} } })], { people: [] });
    const { unreadable, ids } = await scan();
    expect(ids).toEqual(["a"]); // two are listed, but only one ever wrote: it is hers
    expect(unreadable).toEqual(["thread:t_c"]);
  });
});

describe("S6: an answer that is none", () => {
  it("trouble with the platform is an error, never an empty inbox", async () => {
    inbox.add("a", [said("a", 60)]);
    for (const [f, is] of [[{ code: 10, message: "permission" }, { permission: true }], [{ code: 613, message: "calls" }, { rateLimited: true }], [{ code: 2, message: "later", status: 500 }, { certainlyNotSent: false }]] as const) {
      inbox.fault = (kind) => (kind === "list" ? f : null);
      expect((await scan()).end).toMatchObject(is);
    }
    for (const body of [{}, { data: null }, { data: [{}] }, { data: "x" }]) {
      vi.stubGlobal("fetch", async () => Response.json(body));
      expect((await scan()).end).toBeInstanceOf(Error);
    }
  });

  it("three chats in a row that don't answer are the platform's trouble, not the chats'", async () => {
    for (let i = 0; i < 6; i++) inbox.add(`p${i}`, [said(`m${i}`, 60)]);
    inbox.fault = (kind) => (kind === "chat" ? { code: 2, message: "later", status: 500 } : null);
    const r = await scan();
    expect([r.end instanceof Error, r.unreadable]).toEqual([true, []]);
  });

  it("an empty list is calm, and says that it listed nothing", async () => {
    const r = await scan();
    expect([r.end, Object.keys(r.state.seen).length]).toEqual(["calm", 0]);
  });
});

describe("S7 and the rest", () => {
  it("six days are one scan: only chats that changed are opened, once", async () => {
    quiet(90, 0);
    for (let i = 0; i < 90; i++) inbox.of(`old${i}`).messages[0].at = at(60 * 24 * 10 + i);
    for (let d = 0; d < 6; d++) inbox.add(`d${d}`, [said(`d${d}`, 60 * 24 * d + 30)]);
    const r = await scan({ window: { since: at(60 * 24 * 6), until: at(15) } });
    expect([r.end, r.ids.length, inbox.asked]).toEqual(["calm", 6, { list: 4, chat: 6, ids: 0 }]);
  });

  it("a person with an open gap is read again from where it began, though the chat is quiet", async () => {
    inbox.add("a", [said("before", 60 * 24 * 3), said("older", 60 * 24 * 5)]);
    const { taken } = await scan({ gaps: { a: at(60 * 24 * 4) } });
    expect(taken.get("a")).toMatchObject({ since: at(60 * 24 * 4), read: { messages: [{ id: "before" }] } });
  });

  it("nothing outside the window is handed over; what came after it is said", async () => {
    inbox.add("a", [said("old", 60 * 25), said("in", 60), said("after", 5)]);
    const c = (await scan()).taken.get("a")!;
    expect([c.read.messages.map((m) => m.id), c.read.newer]).toEqual([["in"], true]);
  });

  it("someone whose data was deleted is not even opened", async () => {
    inbox.add("gone", [said("g", 60)]);
    inbox.add("a", [said("a", 60)]);
    const r = await scan({ excluded: ["gone"] });
    expect([inbox.read, r.ids, r.state.counts.excluded]).toEqual([["a"], ["a"], 1]);
  });

  it("a chat whose time the platform leaves out is opened every round", async () => {
    inbox.add("a", [said("a", 60)], { updated: null });
    let n = 0;
    inbox.before = (kind) => { if (kind === "chat" && ++n === 1) setTimeout(() => {}, 0); if (kind === "list" && inbox.asked.list === 2) inbox.of("a").messages.push(said("b", 40)); };
    expect((await scan()).ids).toEqual(["a", "b"]);
  });

  it("one request at a time, at least 600 ms apart, and none that could not end in time", async () => {
    quiet(120);
    const times: number[] = [];
    let open = 0;
    inbox.before = () => { times.push(Date.now()); expect(++open).toBe(1); open--; };
    await scan();
    expect(times.length).toBeGreaterThan(4);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(600);
    expect((await scan({ budgetMs: 20_000 })).end).toBe("paused");
  });

  it("only the page's own token and account are used, and no address from an answer is followed", async () => {
    quiet(60);
    const urls: URL[] = [];
    vi.stubGlobal("fetch", async (i: string | URL | Request, init?: RequestInit) => { urls.push(new URL(String(i))); return world.fetch(i, init); });
    await scan();
    expect(new Set(urls.map((u) => `${u.hostname}${u.pathname.replace(/^\/v[\d.]+/, "")} ${u.searchParams.get("access_token")}`))).toEqual(new Set(["graph.facebook.com/ACC/conversations tok"]));
  });
});

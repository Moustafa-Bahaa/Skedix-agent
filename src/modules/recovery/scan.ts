import { PlatformError } from "@/shared/errors";
import type { ChatIds, ChatPage, RecoveredChat } from "@/shared/types";

/**
 * One look through all of a page's private chats, for messages of one window.
 *
 *   list every chat -> read the ones that may matter -> list again -> read what changed -> ... until a round brings nothing new
 *
 * The platform doesn't describe the order of the chats, so no page is ever a reason to stop early: each round goes to the
 * end of the list. A chat that gets a message while we read moves, and can push another past us; that is what the next
 * round is for. A calm round is NOT proof that nothing was missed. It only allows to say how far was looked ("observed");
 * whether that can be trusted is asked of the database, which knows of messages that came another way.
 *
 * Knows nothing of storing or of the platform: both are given. Between two calls everything it needs is in ScanState.
 */

export interface ScanWindow {
  since: string;
  until: string;
}

/** Plain data, because a long scan is continued by a later run. Holds ids of chats and people, never a word anyone wrote. */
export interface ScanState {
  v: 1;
  round: number;
  /** Where the list goes on. Null at its start. */
  after: string | null;
  /** The list of this round was read to its end. */
  listed: boolean;
  /** Markers used in this round, shortened: the same one twice means going in circles. */
  marks: string[];
  /** Still to be read: chat, person, its time in the list, tries. */
  todo: [string, string | null, number | null, number][];
  /** Every chat seen so far, shortened: its time in the list, and how many messages of the window it had (-1: not read). */
  seen: Record<string, [number | null, number]>;
  /** Messages that this round brought and the ones before had not. */
  fresh: number;
  counts: Record<string, number>;
}

export interface ScanDoor {
  chatPage(after: string | null, limit: number): Promise<ChatPage>;
  readChat(chatId: string, window: ScanWindow): Promise<RecoveredChat>;
  chatIds(chatId: string, after: string | null, limit: number): Promise<ChatIds>;
  /** Of these people, those who must not be read. */
  excluded(people: string[]): Promise<Set<string>>;
  /** One chat, read as far as the platform allows. Returns counts to add up. */
  take(chat: { id: string; person: string; name: string | null; since: string; read: RecoveredChat; hidden: string[]; gap: "hidden" | "unusable" | null }): Promise<Record<string, number>>;
  /** It could not be read, tried twice. */
  unreadable(subject: string): Promise<void>;
}

export type ScanEnd = "calm" | "paused";
/** It can't be brought to an end this way. */
export class ScanError extends Error {
  constructor(readonly why: "unclear_end" | "circle" | "unstable" | "too_large") {
    super(`the scan stopped: ${why}`);
  }
}

export const CHATS_PER_PAGE = 50;
export const MAX_CHATS = 5000;
const MAX_ROUNDS = 5;
const IDS_PER_PAGE = 100;
const MAX_ID_PAGES = 10;
/** Every request may take 20 seconds (lib/meta/graph.ts): with less left none is started. */
const RESERVE_MS = 20_000;
const PAUSE_MS = 600;
const TRIES = 2;
/** In a row: then it isn't the chat, it is the platform. */
const MAX_FAILED = 3;

export const newScan = (): ScanState => ({ v: 1, round: 1, after: null, listed: false, marks: [], todo: [], seen: {}, fresh: 0, counts: {} });

/** Short, and enough to tell a few thousand chats apart. */
function short(s: string): string {
  let a = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(s)) a = ((a ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return a.toString(36);
}

export function readState(v: unknown): ScanState | null {
  const s = v as ScanState | null;
  return s?.v === 1 && Array.isArray(s.todo) && Array.isArray(s.marks) && typeof s.seen === "object" && typeof s.round === "number" ? s : null;
}

/** `gaps`: people of whom something was missing before, and since when. Goes on until the list stays calm or the time is up. */
export async function runScan(door: ScanDoor, window: ScanWindow, gaps: Record<string, string>, s: ScanState, deadline: number, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<ScanEnd> {
  let last = 0;
  let failed = 0;
  const outOfTime = () => deadline - Date.now() < RESERVE_MS + PAUSE_MS;
  /** One request after the other, never closer than PAUSE_MS. */
  const ask = async <T>(f: () => Promise<T>): Promise<T> => {
    const wait = last + PAUSE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    add(s, { reads: 1 });
    try { return await f(); } finally { last = Date.now(); }
  };
  const sinceSec = Math.floor(Date.parse(window.since) / 1000);

  for (;;) {
    while (!s.listed) {
      if (outOfTime()) return "paused";
      let page = await ask(() => door.chatPage(s.after, CHATS_PER_PAGE));
      if (page.unclear && page.chats.length >= CHATS_PER_PAGE) {
        // Exactly a full page and no word about another. Asked for one less, the platform has to say that there is one more.
        if (outOfTime()) return "paused";
        page = await ask(() => door.chatPage(s.after, CHATS_PER_PAGE - 1));
      }
      if (page.unclear) throw new ScanError("unclear_end");
      await note(page);
      if (Object.keys(s.seen).length > MAX_CHATS) throw new ScanError("too_large");
      if (!page.next) { s.listed = true; break; }
      if (s.marks.includes(short(page.next))) throw new ScanError("circle");
      s.marks.push(short(page.next));
      s.after = page.next;
    }
    while (s.todo.length) {
      if (outOfTime()) return "paused";
      const [chat, person, at, tries] = s.todo[0];
      const since = person && gaps[person] && gaps[person] < window.since ? gaps[person] : window.since;
      try {
        const got = await readWhole(chat, person, { since, until: window.until });
        if (got === "paused") return "paused";
        const had = s.seen[short(chat)]?.[1] ?? -1;
        if (got > Math.max(had, 0)) s.fresh += got - Math.max(had, 0);
        s.seen[short(chat)] = [at, got];
        s.todo.shift();
        failed = 0;
      } catch (err) {
        if (!(err instanceof PlatformError) || err.permission || err.rateLimited) throw err;
        const final = err.refused || err.gone;
        if (!final && ++failed >= MAX_FAILED) throw err;
        s.todo.shift();
        if (!final && tries + 1 < TRIES) { s.todo.push([chat, person, at, tries + 1]); continue; }
        await door.unreadable(person ?? `thread:${chat}`);
        add(s, { unreadable: 1 });
        s.seen[short(chat)] = [at, s.seen[short(chat)]?.[1] ?? -1];
      }
    }
    if (s.round >= 2 && s.fresh === 0) return "calm";
    if (s.round >= MAX_ROUNDS) throw new ScanError("unstable");
    Object.assign(s, { round: s.round + 1, after: null, listed: false, marks: [], fresh: 0 });
  }

  /** Which chats of this page have to be read (again). */
  async function note(page: ChatPage) {
    const out = await door.excluded([...new Set(page.chats.flatMap((c) => c.contactId ?? []))]);
    for (const c of page.chats) {
      const key = short(c.id);
      if (c.contactId && out.has(c.contactId)) {
        if (!s.seen[key]) add(s, { excluded: 1 });
        s.seen[key] = [c.updated, 0];
        continue;
      }
      const before = s.seen[key];
      if (before && before[0] === c.updated && c.updated !== null && before[1] >= 0) continue;
      const waiting = s.todo.find((t) => t[0] === c.id);
      if (waiting) { waiting[2] = c.updated; continue; }
      const matters = c.updated === null || c.updated >= sinceSec || !c.contactId || Boolean(gaps[c.contactId]);
      if (matters && !(before && before[0] === c.updated && s.round > 1 && before[1] < 0)) s.todo.push([c.id, c.contactId, c.updated, 0]);
      if (!before) s.seen[key] = [c.updated, matters ? -1 : 0];
      else if (!matters) before[0] = c.updated;
    }
  }

  /** Reads one chat, hands it over, and says how many messages of the window it had. */
  async function readWhole(id: string, person: string | null, w: ScanWindow): Promise<number | "paused"> {
    const read = await ask(() => door.readChat(id, w));
    const who = read.contactId ?? person;
    if (person && read.contactId && read.contactId !== person) throw new PlatformError("the chat is another person's than the list said", { refused: true });
    if (!who) {
      if (!read.messages.length && !read.unusable && !read.mayHideMore) return 0; // empty
      throw new PlatformError("nobody can tell whose chat it is", { refused: true });
    }
    let hidden: string[] = [];
    let gap: "hidden" | "unusable" | null = null;
    if (read.mayHideMore) {
      const all = new Set<string>();
      let after: string | null = null;
      let whole = false;
      for (let n = 0; n < MAX_ID_PAGES; n++) {
        if (outOfTime()) return "paused";
        let p: ChatIds = await ask(() => door.chatIds(id, after, IDS_PER_PAGE));
        if (p.unclear && p.ids.length >= IDS_PER_PAGE) {
          if (outOfTime()) return "paused"; // as with a full page of chats
          p = await ask(() => door.chatIds(id, after, IDS_PER_PAGE - 1));
        }
        for (const x of p.ids) if (x.at > w.since && x.at <= w.until) all.add(x.id);
        if (p.unclear) break;
        if (!p.next) { whole = true; break; }
        after = p.next;
      }
      hidden = [...all].filter((x) => !read.shown.includes(x));
      // Without the whole list nobody can say what is missing: then it is a gap, whatever we have.
      if (!whole) [hidden, gap] = [[], "hidden"];
      else if (hidden.length) gap = "hidden";
    }
    if (read.unusable) gap = "unusable";
    add(s, { chats: 1, messages: read.messages.length, ...(gap ? { with_gap: 1 } : {}), unusable: read.unusable });
    add(s, await door.take({ id, person: who, name: read.name, since: w.since, read, hidden, gap }));
    return read.messages.length + hidden.length;
  }
}

const add = (s: ScanState, counts: Record<string, number>) => {
  for (const [k, n] of Object.entries(counts)) s.counts[k] = (s.counts[k] ?? 0) + n;
};

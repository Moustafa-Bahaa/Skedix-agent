import { obj } from "./adapters/shared";
import type { ChannelRow, ChatIds, ChatPage, ListedChat, RecoveredChat, RecoveredMessage } from "@/shared/types";
import { channelToken, graph, GraphNetworkError } from "./graph";

/**
 * Reading private messages back from the Graph API, one request at a time. Only turns answers into plain facts;
 * what to read, and what the facts prove, is decided in modules/recovery.
 *
 * What Meta's reference says, and what follows from it:
 *  - the order of the chats is not described, so a page never tells what is on the next one
 *  - the details of about the last 20 messages of a chat are given; older ones only as ids. Asking for one of those
 *    answers that it was deleted. That is not a deletion, and nothing here reads it as one
 *  - chats in the Requests folder that were quiet for 30 days are left out, and nothing says so
 */

/** Details Meta gives for one chat. */
const SHOWN = 20;
const DAY_MS = 86_400_000;
/** What a message without readable words is stored as: a photo, a share, something newer than the API. */
export const NO_TEXT = "(رسالة من غير نص ظاهر: صورة أو ملف أو مشاركة)";

type RecoveryChannel = Pick<ChannelRow, "platform" | "external_id" | "page_id" | "access_token" | "name">;

const safe = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= max && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;
const idOf = (v: unknown) => safe(v, 1000);

function time(v: unknown): number {
  if (typeof v !== "string") return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.exec(v);
  if (!m) return NaN;
  const [year, month, day] = m.slice(1, 4).map(Number);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return NaN;
  const at = Date.parse(v);
  return at > Date.now() + DAY_MS ? NaN : at;
}

/** Never follows an address from the answer: only the marker is taken, as a parameter of our own request. */
function paging(raw: unknown, count: number, limit: number, asked: string | null): { next: string | null; unclear: boolean } {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) return { next: null, unclear: true };
  const p = obj(raw);
  if (p.next === undefined || p.next === null) return { next: null, unclear: count >= limit };
  const next = safe(obj(p.cursors).after, 4096);
  return next && next !== asked ? { next, unclear: false } : { next: null, unclear: true };
}

const platformName = (ch: RecoveryChannel) => (ch.platform === "instagram" ? "instagram" : "messenger");
const isOwn = (ch: RecoveryChannel, id: string) => id === ch.external_id || id === ch.page_id;

/** The one person in the chat. Null when it isn't clear that there is exactly one. */
function personIn(ch: RecoveryChannel, participants: unknown): { id: string; name: string | null } | null {
  const data = obj(participants).data;
  if (!Array.isArray(data)) return null;
  const all = data.map((x) => ({ id: idOf(obj(x).id), name: safe(obj(x).name, 200) ?? safe(obj(x).username, 200) }));
  if (all.some((x) => !x.id)) return null;
  const others = all.filter((x) => !isOwn(ch, x.id!));
  return others.length === 1 ? { id: others[0].id!, name: others[0].name } : null;
}

export async function chatPage(ch: RecoveryChannel, after: string | null, limit: number): Promise<ChatPage> {
  const res = obj(
    await graph<unknown>(`${encodeURIComponent(ch.page_id)}/conversations`, channelToken(ch), {
      params: { platform: platformName(ch), limit: String(limit), fields: "id,updated_time,participants{id}", ...(after ? { after } : {}) },
    }),
  );
  if (!Array.isArray(res.data) || res.data.length > limit) throw new GraphNetworkError("the list of chats can't be read");
  const chats = res.data.map((raw): ListedChat => {
    const t = obj(raw);
    const id = idOf(t.id);
    if (!id) throw new GraphNetworkError("a chat without an id");
    const updated = time(t.updated_time);
    return { id, contactId: personIn(ch, t.participants)?.id ?? null, updated: Number.isNaN(updated) ? null : Math.floor(updated / 1000) };
  });
  return { chats, ...paging(res.paging, chats.length, limit, after) };
}

/** Only the business account itself is an own party. On Instagram the linked Page's id is no substitute. */
function readMessage(ch: RecoveryChannel, raw: unknown): (RecoveredMessage & { person: string }) | null {
  const m = obj(raw);
  const at = time(m.created_time);
  const id = idOf(m.id);
  const from = idOf(obj(m.from).id);
  const recipients = obj(m.to).data;
  const to = Array.isArray(recipients) && recipients.length === 1 ? idOf(obj(recipients[0]).id) : null;
  if (Number.isNaN(at) || !id || !from || !to) return null;
  const out = from === ch.external_id;
  if (out === (to === ch.external_id) || isOwn(ch, out ? to : from)) return null;
  if (m.is_unsupported !== undefined && typeof m.is_unsupported !== "boolean") return null;
  if (m.message !== undefined && m.message !== null && typeof m.message !== "string") return null;
  const words = typeof m.message === "string" ? m.message : "";
  if (words.length > 20_000) return null;
  return { id, direction: out ? "out" : "in", text: words.trim() ? words : NO_TEXT, at: new Date(at).toISOString(), person: out ? to : from };
}

/** One chat, with what the platform shows of it. Whatever is not clear is counted, never guessed. */
export async function readChat(ch: RecoveryChannel, chatId: string, window: { since: string; until: string }): Promise<RecoveredChat> {
  const res = obj(
    await graph<unknown>(encodeURIComponent(chatId), channelToken(ch), {
      params: { fields: `id,participants{id,name,username},messages.limit(${SHOWN}){id,message,created_time,from,to,is_unsupported}` },
    }),
  );
  const edge = obj(res.messages);
  if (res.id !== chatId || (res.messages !== undefined && !Array.isArray(edge.data))) throw new GraphNetworkError("the chat can't be read");
  const data = (edge.data ?? []) as unknown[];
  const [since, until] = [Date.parse(window.since), Date.parse(window.until)];
  const found = new Map<string, RecoveredMessage & { person: string }>();
  const bad = new Set<string>();
  let unusable = 0;
  let newer = false;
  let first = Infinity;
  for (const raw of data) {
    const m = readMessage(ch, raw);
    const at = time(obj(raw).created_time);
    if (!Number.isNaN(at)) first = Math.min(first, at);
    if (!Number.isNaN(at) && at <= since) continue; // nothing of ours, whatever it is
    if (!Number.isNaN(at) && at > until) { newer = true; continue; }
    const before = m && found.get(m.id);
    if (!m || bad.has(m.id) || (before && (before.at !== m.at || before.text !== m.text || before.direction !== m.direction))) {
      unusable++;
      if (m) { found.delete(m.id); bad.add(m.id); }
      continue;
    }
    found.set(m.id, m);
  }
  const listed = personIn(ch, res.participants);
  const people = new Set([...found.values()].map((m) => m.person));
  if (listed) people.add(listed.id);
  const contactId = people.size === 1 ? [...people][0] : null;
  if (people.size > 1) throw new GraphNetworkError("the chat has more than one person");
  const more = data.length >= SHOWN || paging(edge.paging, 0, 1, null).next !== null || paging(edge.paging, 0, 1, null).unclear;
  return {
    contactId, name: listed?.name ?? null,
    messages: [...found.values()].map(({ person: _, ...m }) => m).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
    shown: data.map((x) => idOf(obj(x).id)).filter((x) => x !== null),
    unusable, newer,
    visibleFrom: Number.isFinite(first) ? new Date(first).toISOString() : null,
    // Older than the window is in sight: whatever was left out is older still, or was shown.
    mayHideMore: more && !(first <= since),
  };
}

export async function chatIds(ch: RecoveryChannel, chatId: string, after: string | null, limit: number): Promise<ChatIds> {
  const res = obj(
    await graph<unknown>(`${encodeURIComponent(chatId)}/messages`, channelToken(ch), { params: { fields: "id,created_time", limit: String(limit), ...(after ? { after } : {}) } }),
  );
  if (!Array.isArray(res.data)) throw new GraphNetworkError("the ids of a chat can't be read");
  const ids = res.data.map((x) => ({ id: idOf(obj(x).id), at: time(obj(x).created_time) }));
  if (ids.some((x) => !x.id || Number.isNaN(x.at))) return { ids: [], next: null, unclear: true };
  return { ids: ids.map((x) => ({ id: x.id!, at: new Date(x.at).toISOString() })), ...paging(res.paging, ids.length, limit, after) };
}

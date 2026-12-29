/**
 * A page's private chats as the Graph API shows them, for reading back. The page marker is a place in the list as it is
 * at that moment, so a chat that moves while someone reads can push another past them, as on the real thing.
 */
export interface Said { id: string; text?: string | null; at: string; fromPage?: boolean; /** Changes to the raw answer. */ raw?: Record<string, unknown> }
export interface Chat { id: string; person: string; name?: string; messages: Said[]; /** What the list says instead of the real time. */ updated?: string | null; people?: string[] }

const sec = (iso: string) => iso.replace(/\.\d+Z$/, "+0000"); // whole seconds, as Meta gives them
const last = (c: Chat) => c.messages.reduce((m, x) => (x.at > m ? x.at : m), "1970-01-01T00:00:00.000Z");

export class Inbox {
  chats: Chat[] = [];
  account = "ACC";
  /** Nothing says how Meta sorts the chats. */
  order: "newest" | "oldest" | "shuffled" | "as_is" = "newest";
  /** Before every answer: what else happens at that moment. `n` counts the answers. */
  before: ((kind: "list" | "chat" | "ids", n: number) => void | Promise<void>) | null = null;
  /** An error instead of an answer. */
  fault: ((kind: "list" | "chat" | "ids", n: number, id: string) => { code: number; message: string; status?: number } | null) | null = null;
  /** The last page is full, and nothing says that it was the last. */
  silentEnd: "none" | "honest" | "always" = "none";
  asked = { list: 0, chat: 0, ids: 0 };
  read: string[] = [];
  private seed = 7;

  private rand() { this.seed = (this.seed * 1103515245 + 12345) % 2147483648; return this.seed / 2147483648; }
  add(person: string, messages: Said[], o: Partial<Chat> = {}) { const c = { id: `t_${person}`, person, messages, ...o }; this.chats.push(c); return c; }
  of(person: string) { return this.chats.find((c) => c.person === person)!; }
  has(parts: string[]) { return parts[1] === "conversations" || this.chats.some((c) => c.id === parts[0]); }

  private sorted(): Chat[] {
    if (this.order === "as_is") return this.chats;
    if (this.order === "shuffled") return this.chats.map((c) => [this.rand(), c] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    return [...this.chats].sort((a, b) => (this.order === "newest" ? last(b).localeCompare(last(a)) : last(a).localeCompare(last(b))));
  }

  async answer(parts: string[], q: URLSearchParams): Promise<Response> {
    const kind = parts[1] === "conversations" ? "list" : parts[1] === "messages" ? "ids" : "chat";
    const n = ++this.asked[kind];
    await this.before?.(kind, n);
    const f = this.fault?.(kind, n, parts[0]);
    if (f) return Response.json({ error: { code: f.code, message: f.message } }, { status: f.status ?? 400 });
    const limit = Number(q.get("limit") ?? 25);
    const start = Number(q.get("after") ?? 0);
    const page = <X>(all: X[]) => ({ rows: all.slice(start, start + limit), paging: start + limit < all.length ? { cursors: { before: "b", after: String(start + limit) }, next: "https://graph.facebook.com/never-follow-this" } : { cursors: { before: "b", after: "end" } } });
    if (kind === "list") {
      const { rows, paging } = page(this.sorted());
      const full = rows.length === limit && !("next" in paging);
      return Response.json({
        data: rows.map((c) => ({ id: c.id, ...(c.updated === null ? {} : { updated_time: sec(c.updated ?? last(c)) }), participants: { data: [this.account, ...(c.people ?? [c.person])].map((id) => ({ id })) } })),
        paging: this.silentEnd === "always" && rows.length === limit ? {} : this.silentEnd === "honest" && full ? {} : paging,
      });
    }
    const c = this.chats.find((x) => x.id === parts[0]);
    if (!c) return Response.json({ error: { code: 100, message: "Object does not exist" } }, { status: 400 });
    const all = [...c.messages].sort((a, b) => b.at.localeCompare(a.at));
    if (kind === "ids") {
      const { rows, paging } = page(all);
      return Response.json({ data: rows.map((m) => ({ id: m.id, created_time: sec(m.at) })), paging });
    }
    this.read.push(c.person);
    const people = [{ id: this.account, username: "page" }, ...(c.people ?? [c.person]).map((id) => ({ id, name: c.name ?? "ali" }))];
    return Response.json({
      id: c.id, participants: { data: people },
      messages: {
        data: all.slice(0, 20).map((m) => ({ id: m.id, ...(m.text === null ? {} : { message: m.text ?? `نص ${m.id}` }), created_time: sec(m.at), from: { id: m.fromPage ? this.account : c.person }, to: { data: [{ id: m.fromPage ? c.person : this.account }] }, ...m.raw })),
        ...(all.length > 20 ? { paging: { cursors: { after: "x" }, next: "https://graph.facebook.com/never-follow-this" } } : {}),
      },
    });
  }
}

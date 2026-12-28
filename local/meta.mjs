import { createHmac } from "node:crypto";

/**
 * A pretend Facebook and Instagram. What the app reads from Meta and sends to it stays in the
 * local database (schema `local`), and a new comment reaches the app the way Meta delivers it:
 * a signed webhook call.
 */
export const ACCOUNTS = {
  facebook: { id: "100000000000001", name: "صفحة التجربة", username: null },
  instagram: { id: "200000000000002", name: "test_page", username: "test_page" },
};
const POSTS = {
  facebook: [{ id: `${ACCOUNTS.facebook.id}_11`, text: "أسرع طريقة تتعلم بيها البرمجة في 2026" }, { id: `${ACCOUNTS.facebook.id}_12`, text: "5 أدوات ذكاء اصطناعي هتوفر وقتك" }],
  instagram: [{ id: "17900000000000021", text: "إزاي تنزّل iDroid على موبايلك" }, { id: "17900000000000022", text: "الفرق بين React و Next.js" }],
};
const PLATFORM = Object.fromEntries(Object.entries(ACCOUNTS).map(([p, a]) => [a.id, p]));
const POST = Object.fromEntries(Object.entries(POSTS).flatMap(([p, all]) => all.map((x) => [x.id, { ...x, platform: p }])));

const TABLE = `create table if not exists local.meta (
  id text primary key, platform text not null, kind text not null, post_id text, parent_id text,
  person_id text not null, person text not null, own boolean not null default false, hidden boolean not null default false,
  text text not null, at timestamptz not null default now()
)`;

export async function createMeta(pg, { appSecret, appUrl }) {
  await pg.exec(TABLE);
  /** "ok", or "reject": Meta refuses every send. */
  const state = { sending: "ok" };
  const all = async (sql, args) => (await pg.query(sql, args)).rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  const add = (r) =>
    pg.query("insert into local.meta (id, platform, kind, post_id, parent_id, person_id, person, own, text, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [
      r.id, r.platform, r.kind, r.post_id ?? null, r.parent_id ?? null, r.person_id, r.person, r.own ?? false, r.text, r.at ?? new Date().toISOString(),
    ]);
  const newId = () => `${Date.now()}${Math.floor(Math.random() * 1e4)}`;

  const show = (r) =>
    r.platform === "instagram"
      ? { id: r.id, text: r.text, timestamp: r.at, username: r.person, from: { id: r.person_id, username: r.person } }
      : { id: r.id, message: r.text, created_time: r.at, from: { id: r.person_id, name: r.person }, ...(r.parent_id ? { parent: { id: r.parent_id } } : {}) };
  const withReplies = async (r) => {
    const data = (await all("select * from local.meta where parent_id = $1 order by at", [r.id])).map(show);
    return r.platform === "instagram" ? { ...show(r), replies: { data } } : { ...show(r), comments: { data } };
  };
  const error = (code, message) => ({ status: 400, body: { error: { code, message } } });

  async function read(parts, q) {
    const [target, edge] = parts;
    const platform = PLATFORM[target];
    if (platform && !edge) return { body: { id: target, name: ACCOUNTS[platform].name, username: ACCOUNTS[platform].username ?? undefined } };
    if (platform && (edge === "posts" || edge === "media")) {
      const data = [];
      for (const [i, p] of POSTS[platform].entries()) {
        const n = (await all("select now() as at, count(*)::int as n from local.meta where post_id = $1 and not own", [p.id]))[0].n;
        const at = new Date(Date.now() - (i + 1) * 86400_000).toISOString();
        data.push(
          platform === "instagram"
            ? { id: p.id, caption: p.text, timestamp: at, like_count: 40 + n * 3, comments_count: n, permalink: "https://example.com/" }
            : { id: p.id, message: p.text, created_time: at, permalink_url: "https://example.com/", shares: { count: 2 }, reactions: { summary: { total_count: 40 + n * 3 } }, comments: { summary: { total_count: n } } },
        );
      }
      return { body: { data } };
    }
    if (platform && edge === "conversations") {
      const rows = await all("select * from local.meta where kind = 'message' and platform = $1 and (person_id = $2 or parent_id = $2) order by at desc limit 20", [
        q.get("platform") === "instagram" ? "instagram" : "facebook", q.get("user_id"),
      ]);
      return { body: { data: [{ id: "T", messages: { data: rows.map((r) => ({ id: r.id, message: r.text, created_time: r.at, from: { id: r.person_id } })) } }] } };
    }
    if (edge === "comments" && POST[target]) {
      const top = POST[target].platform === "instagram" || q.get("filter") === "toplevel";
      const rows = await all(`select * from local.meta where kind = 'comment' and post_id = $1 ${top ? "and parent_id is null" : ""} order by at desc`, [target]);
      const start = Number(q.get("after") ?? 0);
      const page = rows.slice(start, start + 50);
      const more = rows.length > start + 50;
      return { body: { data: await Promise.all(page.map((r) => (top ? withReplies(r) : show(r)))), paging: more ? { cursors: { after: String(start + 50) }, next: "x" } : {} } };
    }
    if (POST[target]) return { body: { id: target, message: POST[target].text, caption: POST[target].text } };
    const [row] = await all("select * from local.meta where id = $1", [target]);
    if (row) return { body: { ...(await withReplies(row)), is_hidden: Boolean(row.hidden), hidden: Boolean(row.hidden) } };
    const [person] = await all("select person, at from local.meta where person_id = $1 limit 1", [target]);
    return person ? { body: { id: target, name: person.person } } : error(100, "Object does not exist, cannot be loaded");
  }

  /** Many reads in one request, each with its own answer. */
  async function batch(text) {
    const reads = JSON.parse(new URLSearchParams(text).get("batch"));
    return {
      body: await Promise.all(
        reads.map(async ({ relative_url }) => {
          const url = new URL(relative_url, "http://x/");
          const { status = 200, body } = await read(url.pathname.split("/").filter(Boolean), url.searchParams);
          return { code: status, body: JSON.stringify(body) };
        }),
      ),
    };
  }

  async function send(parts, type, text) {
    if (!parts.length) return batch(text);
    const [target, edge] = parts;
    if (edge === "subscribed_apps") return { body: { success: true } };
    if (state.sending === "reject") return error(100, "Invalid parameter (local: sending is set to fail)");
    if (edge === "messages") {
      const b = JSON.parse(text);
      const [last] = await all("select platform, at from local.meta where person_id = $1 and kind = 'message' limit 1", [b.recipient.id]);
      if (!last) return error(100, "No matching user found");
      const own = ACCOUNTS[last.platform];
      const id = `m_${newId()}`;
      await add({ id, platform: last.platform, kind: "message", parent_id: b.recipient.id, person_id: own.id, person: own.name, own: true, text: b.message.text });
      return { body: { message_id: id } };
    }
    const [row] = await all("select * from local.meta where id = $1", [target]);
    if (!row) return error(100, "Object does not exist, cannot be loaded");
    const form = type.includes("json") ? new URLSearchParams(JSON.parse(text)) : new URLSearchParams(text);
    if (edge === "comments" || edge === "replies") {
      const own = ACCOUNTS[row.platform];
      const id = newId();
      await add({ id, platform: row.platform, kind: "comment", post_id: row.post_id, parent_id: row.parent_id ?? row.id, person_id: own.id, person: own.name, own: true, text: form.get("message") ?? "" });
      return { body: { id } };
    }
    if (form.has("hide") || form.has("is_hidden")) {
      await pg.query("update local.meta set hidden = true where id = $1", [target]);
      return { body: { success: true } };
    }
    return error(100, `local: ${edge} is not known`);
  }

  async function deliver(platform, entry) {
    const raw = JSON.stringify({ object: platform === "facebook" ? "page" : "instagram", entry: [{ id: ACCOUNTS[platform].id, time: Date.now(), ...entry }] });
    const res = await fetch(`${appUrl}/api/webhooks/meta`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(raw).digest("hex")}` },
      body: raw,
    });
    if (!res.ok) throw new Error(`the app answered ${res.status} to the webhook`);
  }

  return {
    state,
    /** The Graph API. `path`: without the version. */
    graph: (method, path, q, type, text) => {
      const parts = path.split("/").filter(Boolean);
      return method === "GET" ? read(parts, q) : send(parts, type, text);
    },
    /** Somebody writes a comment or a message. `quiet`: not delivered, only there to be read by the sync. */
    async write({ platform, kind, person, text, quiet = false, at }) {
      const own = ACCOUNTS[platform];
      const personId = `9${[...person].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 1e12, 7)}`;
      const id = kind === "message" ? `m_${newId()}` : newId();
      const post = POSTS[platform][0].id;
      await add({ id, platform, kind, post_id: kind === "message" ? null : post, person_id: personId, person, text, at });
      if (quiet) return;
      if (kind === "message") return deliver(platform, { messaging: [{ sender: { id: personId }, recipient: { id: own.id }, timestamp: Date.now(), message: { mid: id, text } }] });
      const value =
        platform === "facebook"
          ? { item: "comment", verb: "add", comment_id: id, post_id: post, parent_id: post, from: { id: personId, name: person }, message: text, created_time: Math.floor(Date.now() / 1000) }
          : { id, media: { id: post }, from: { id: personId, username: person }, text };
      return deliver(platform, { changes: [{ field: platform === "facebook" ? "feed" : "comments", value }] });
    },
    /** What the app sent, newest first. */
    sent: () =>
      all(`select o.text, o.at, o.platform, o.kind, coalesce(c.text, '') as answered, coalesce(c.person, p.person, '') as person
           from local.meta o left join local.meta c on o.kind = 'comment' and c.id = o.parent_id
           left join lateral (select person from local.meta x where o.kind = 'message' and x.person_id = o.parent_id limit 1) p on true
           where o.own order by o.at desc limit 30`),
  };
}


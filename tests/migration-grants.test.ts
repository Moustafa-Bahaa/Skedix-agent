import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Migration 0014 on a real Postgres, used as the server uses it: as service_role, which is not
 * the owner of the tables. Supabase used to give that role every right on new tables by itself;
 * a project can turn that off. What our file grants has to be enough, and no more, in both.
 */

const dir = path.join(process.cwd(), "supabase/migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const sql = (f: string) => readFileSync(path.join(dir, f), "utf8");
const [A, B] = ["00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b"];
const NEW = ["channel_transfers", "comment_actions"];

async function database(defaults: "open" | "closed"): Promise<PGlite> {
  const pg = await PGlite.create({ extensions: { pgcrypto } });
  await pg.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const f of files.filter((x) => x < "0014")) await pg.exec(sql(f));
  // The tables from before keep what they were given; it is the new ones that get nothing.
  if (defaults === "closed") await pg.exec(`alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
    alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;`);
  for (const f of files.filter((x) => x >= "0014")) await pg.exec(sql(f));
  await pg.exec(`insert into workspaces (id, name, slug) values ('${A}', 'A', 'wsa'), ('${B}', 'B', 'wsb')`);
  return pg;
}
const as = async <T>(pg: PGlite, role: string, run: () => Promise<T>): Promise<T> => {
  await pg.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
};
const connect = (ws: string, page = "P1") => `select * from connect_channel('${ws}', 'facebook', '${page}', '${page}', 'page', null, 'TOKEN', null)`;
const release = (page = "P1") => `update channels set status = 'disconnected', access_token = null, released_at = now() where external_id = '${page}' and status = 'active'`;
const state = async (pg: PGlite) => (await pg.query("select (select json_agg(c order by id) from channels c) as c, (select json_agg(v order by id) from conversations v) as v, (select count(*)::int from channel_transfers) as t, (select count(*)::int from action_log) as l")).rows[0];

describe.each(["open", "closed"] as const)("with Supabase's own grants for new tables %s", (defaults) => {
  let pg: PGlite;
  beforeAll(async () => void (pg = await database(defaults)), 60_000);

  it("the server can move a page and record a hide", async () => {
    await as(pg, "service_role", async () => {
      const [a] = (await pg.query<{ id: string }>(connect(A))).rows;
      await pg.query(`insert into conversations (platform, workspace_id, channel_id, kind, thread_key, status) values ('facebook', '${A}', '${a.id}', 'comment', 'C1', 'needs_owner')`);
      const [h] = (await pg.query<{ id: string }>(`insert into comment_actions (workspace_id, channel_id, conversation_id, platform, page_external_id, comment_id) select '${A}', '${a.id}', id, 'facebook', 'P1', 'C1' from conversations returning id`)).rows;
      expect((await pg.query(`update comment_actions set status = 'succeeded', error = null, finished_at = now() where id = '${h.id}' and status = 'pending' returning *`)).rows).toHaveLength(1);
      await pg.query(release());
      const [b] = (await pg.query<{ id: string; workspace_id: string }>(connect(B))).rows;
      expect(b.workspace_id).toBe(B);
      expect((await pg.query("select from_channel, to_channel from channel_transfers")).rows).toEqual([{ from_channel: a.id, to_channel: b.id }]);
    });
  });

  it("the server gets exactly this much on the new tables, and browsers get nothing", async () => {
    const { rows } = await pg.query<{ t: string; r: string; p: string }>(`select t, r, p from unnest($1::text[]) t, unnest(array['service_role','anon','authenticated']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege(r, t, p) order by 1, 2, 3`, [NEW]);
    expect(rows).toEqual(NEW.flatMap((t) => ["INSERT", "SELECT"].map((p) => ({ t, r: "service_role", p }))));
    const cols = await pg.query<{ c: string }>(`select t || '.' || attname as c from unnest($1::text[]) t join pg_attribute on attrelid = t::regclass and attnum > 0 and not attisdropped where has_column_privilege('service_role', t, attname, 'UPDATE') order by 1`, [NEW]);
    expect(cols.rows.map((r) => r.c)).toEqual(["channel_transfers.to_channel", "comment_actions.error", "comment_actions.finalized_at", "comment_actions.finished_at", "comment_actions.status"]);
    const fns = await pg.query(`select proname, r from pg_proc, unnest(array['anon','authenticated']) r where pronamespace = 'public'::regnamespace and proname in ('connect_channel','guard_outbound_action','guard_comment_action','guard_moved_conversation') and has_function_privilege(r, oid, 'EXECUTE')`);
    expect(fns.rows).toEqual([]);
  });

  it("the record can't be rewritten or deleted, only finished", async () => {
    for (const q of ["update comment_actions set actor_user_id = null", "update comment_actions set comment_id = 'X'", "delete from comment_actions", "update channel_transfers set from_workspace = null", "delete from channel_transfers"]) {
      await expect(as(pg, "service_role", () => pg.query(q)), q).rejects.toThrow(/permission denied/);
    }
    await expect(as(pg, "service_role", () => pg.query("update comment_actions set status = 'pending'"))).rejects.toThrow(/cannot start again/);
    for (const role of ["anon", "authenticated"]) await expect(as(pg, role, () => pg.query(connect(A, "P9")))).rejects.toThrow(/permission denied/);
  });

  it.each([
    ["to fill in the new page", "revoke update (to_channel) on channel_transfers from service_role", "grant update (to_channel) on channel_transfers to service_role"],
    ["to write the move", "revoke insert on channel_transfers from service_role", "grant insert on channel_transfers to service_role"],
    ["to see what is being hidden", "revoke select on comment_actions from service_role", "grant select on comment_actions to service_role"],
    ["to write the log", "revoke insert on action_log from service_role", "grant insert on action_log to service_role"],
  ])("a missing right %s: the move fails as a whole, and works once it is there", async (_, take, give) => {
    const page = `Q${Math.random().toString(36).slice(2, 8)}`;
    await as(pg, "service_role", async () => {
      await pg.query(connect(A, page));
      await pg.query(`insert into conversations (platform, workspace_id, channel_id, kind, thread_key, status) select 'facebook', '${A}', id, 'comment', '${page}', 'needs_owner' from channels where external_id = '${page}'`);
      await pg.query(release(page));
    });
    await pg.exec(take);
    const before = await state(pg);
    await expect(as(pg, "service_role", () => pg.query(connect(B, page)))).rejects.toThrow(/permission denied/);
    expect(await state(pg)).toEqual(before);
    await pg.exec(give);
    expect((await as(pg, "service_role", () => pg.query<{ workspace_id: string }>(connect(B, page)))).rows[0].workspace_id).toBe(B);
  });

  it("runs again without changing what is there", async () => {
    const before = await state(pg);
    await pg.exec(sql(files.find((f) => f.startsWith("0014"))!));
    expect(await state(pg)).toEqual(before);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

/** A real Postgres that lives in a folder of this project: nothing to install, and nobody else's data. */

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

// What Supabase has before our own files run.
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth; create table auth.users (id uuid primary key);
  create schema local; create table local.migrations (name text primary key);
`;

/** `dir`: where to keep it. Undefined: in memory. Runs the migrations that are new, so pulling a new phase is enough. */
export async function openDatabase(dir) {
  const pg = await PGlite.create({ dataDir: dir, extensions: { pgcrypto } });
  const { rows } = await pg.query("select to_regclass('local.migrations') is not null as ready");
  if (!rows[0].ready) await pg.exec(SUPABASE);
  const done = new Set((await pg.query("select name from local.migrations")).rows.map((r) => r.name));
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
  for (const f of files) {
    await pg.transaction(async (tx) => {
      await tx.exec(readFileSync(new URL(f, MIGRATIONS), "utf8"));
      await tx.query("insert into local.migrations values ($1)", [f]);
    });
  }
  return { pg, added: files };
}

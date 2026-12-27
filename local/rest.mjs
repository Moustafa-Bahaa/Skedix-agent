/**
 * Answers Supabase's REST calls (PostgREST) from the local Postgres: the part of it that this
 * app uses. Each request is one SQL statement, as in the real one. The whole test suite can run
 * on it (see README), which is how it is kept honest.
 */
const MAX_ROWS = 1000;
const NOT_FILTERS = new Set(["select", "order", "limit", "offset", "columns", "on_conflict"]);

const id = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw fail(400, "PGRST100", `not a name: ${name}`);
  return `"${name}"`;
};
const lit = (v) => `'${String(v).replaceAll("'", "''")}'`;
const fail = (status, code, message, details = null) => Object.assign(new Error(message), { status, code, details });

/** Splits "a,b(c,d),e" on commas outside brackets and quotes. */
function split(s) {
  const out = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (ch === "," && !depth && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const unquote = (s) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);
const OPS = { eq: "=", neq: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=" };

function condition(col, expr) {
  if (expr.startsWith("not.")) return `not (${condition(col, expr.slice(4))})`;
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const arg = expr.slice(dot + 1);
  if (OPS[op]) return `${col} ${OPS[op]} ${lit(unquote(arg))}`;
  if (op === "is" && /^(null|true|false)$/.test(arg)) return `${col} is ${arg}`;
  if (op === "in") {
    const list = split(arg.slice(1, -1)).map((v) => lit(unquote(v)));
    return list.length ? `${col} in (${list})` : "false";
  }
  if (op === "ov") return `${col} && ${lit(arg)}`;
  if (op === "like" || op === "ilike") return `${col} ${op} ${lit(unquote(arg).replaceAll("*", "%"))}`;
  throw fail(400, "PGRST100", `the local database doesn't know the filter "${op}"`);
}

function logic(body, mode) {
  const parts = split(body).map((p) => {
    const m = p.match(/^(or|and)\(([\s\S]*)\)$/);
    if (m) return logic(m[2], m[1]);
    const dot = p.indexOf(".");
    return condition(`t.${id(p.slice(0, dot))}`, p.slice(dot + 1));
  });
  return `(${parts.join(` ${mode} `)})`;
}

/** The parent row that `rel` stands for: workspaces -> t.workspace_id. */
const parent = (rel) => `r.id = t.${id(`${rel.replace(/s$/, "")}_id`)}`;

function where(params) {
  const all = [];
  for (const [k, v] of params) {
    if (NOT_FILTERS.has(k)) continue;
    if (k === "or" || k === "and") all.push(logic(v.slice(1, -1), k));
    else if (k.includes(".")) {
      const [rel, col] = k.split(".");
      all.push(`exists (select 1 from ${id(rel)} r where ${parent(rel)} and ${condition(`r.${id(col)}`, v)})`);
    } else all.push(condition(`t.${id(k)}`, v));
  }
  return all.length ? `where ${all.join(" and ")}` : "";
}

function columns(params) {
  return split((params.get("select") ?? "*").replace(/\s/g, "") || "*")
    .map((c) => {
      const m = c.match(/^(\w+)(?:!inner)?\((.*)\)$/);
      if (!m) return c === "*" ? "t.*" : `t.${id(c)}`;
      const cols = m[2] === "*" ? "r.*" : m[2].split(",").map((x) => `r.${id(x)}`).join(",");
      return `(select to_json(x) from (select ${cols} from ${id(m[1])} r where ${parent(m[1])}) x) as ${id(m[1])}`;
    })
    .join(", ");
}

function orderBy(params) {
  const o = params.get("order");
  if (!o) return "";
  return `order by ${o
    .split(",")
    .map((k) => {
      const [c, ...how] = k.split(".");
      return `t.${id(c)} ${how.includes("desc") ? "desc" : "asc"}${how.includes("nullsfirst") ? " nulls first" : how.includes("nullslast") ? " nulls last" : ""}`;
    })
    .join(", ")}`;
}

function write(method, table, params, prefer, body) {
  const t = id(table);
  if (method === "DELETE") return `delete from ${t} t ${where(params)} returning t.*`;
  const json = lit(JSON.stringify(body));
  if (method === "PATCH") {
    const set = Object.keys(body).map((c) => `${id(c)} = b.${id(c)}`);
    return `update ${t} t set ${set} from json_populate_record(null::${t}, ${json}) b ${where(params)} returning t.*`;
  }
  const rows = Array.isArray(body) ? body : [body];
  const cols = (params.get("columns")?.split(",").map(unquote) ?? [...new Set(rows.flatMap(Object.keys))]).map(id);
  const from = cols.length ? `(${cols}) select ${cols} from json_populate_recordset(null::${t}, ${lit(JSON.stringify(rows))})` : "default values";
  const key = params.get("on_conflict");
  let conflict = "";
  if (prefer.includes("resolution=ignore-duplicates")) conflict = `on conflict ${key ? `(${key.split(",").map(id)})` : ""} do nothing`;
  if (prefer.includes("resolution=merge-duplicates")) conflict = `on conflict (${(key ?? "id").split(",").map(id)}) do update set ${cols.map((c) => `${c} = excluded.${c}`)}`;
  return `insert into ${t} as t ${from} ${conflict} returning t.*`;
}

const STATUS = [[/^23(503|505)$/, 409], [/^42P01$/, 404], [/^42883$/, 404]];

export function createRest(pg) {
  const json = async (sql) => {
    const { rows } = await pg.query(`select coalesce(json_agg(x), '[]')::text as j from (${sql}) x`);
    return rows[0].j;
  };

  async function rpc(name, args) {
    const { rows } = await pg.query(
      `select p.proretset as many, t.typtype = 'c' as composite, t.typname = 'void' as nothing, p.proargnames as names,
              (select array_agg(format_type(a, null) order by n) from unnest(p.proargtypes) with ordinality u(a, n)) as types
       from pg_proc p join pg_type t on t.oid = p.prorettype where p.proname = ${lit(name)} and p.pronamespace = 'public'::regnamespace`,
    );
    const f = rows[0];
    if (!f) throw fail(404, "PGRST202", `no function ${name}`);
    const given = Object.keys(args ?? {});
    const types = given.map((a) => {
      const i = (f.names ?? []).indexOf(a);
      if (i < 0) throw fail(404, "PGRST202", `${name} has no argument ${a}`);
      return `${id(a)} ${f.types[i]}`;
    });
    const call = `${id(name)}(${given.map((a) => `${id(a)} => a.${id(a)}`)})`;
    const from = given.length ? `from json_to_record(${lit(JSON.stringify(args))}) as a(${types}), lateral ${call} f` : `from ${call} f`;
    if (f.nothing) return void (await pg.query(`select 1 ${from}`));
    if (f.composite) {
      const all = await json(`select f.* ${from}`);
      return f.many ? all : JSON.stringify(JSON.parse(all)[0] ?? null);
    }
    return (await pg.query(`select to_json(f)::text as j ${from}`)).rows[0].j;
  }

  /** @returns {Promise<{ status: number, headers?: object, body?: string }>} */
  return async function handle(method, path, params, headers, text) {
    try {
      const body = text ? JSON.parse(text) : null;
      if (path.startsWith("rpc/")) {
        const out = await rpc(path.slice(4), body);
        return out === undefined ? { status: 204 } : { status: 200, body: out };
      }
      const prefer = headers.prefer ?? "";
      const reading = method === "GET" || method === "HEAD";
      let count = "*";
      if (reading && prefer.includes("count=exact")) count = (await pg.query(`select count(*)::int as n from ${id(path)} t ${where(params)}`)).rows[0].n;
      if (method === "HEAD") return { status: 200, headers: { "content-range": `*/${count}` } };

      if (method === "PATCH" && !Object.keys(body).length) return { status: 204 };
      const limit = Math.min(Number(params.get("limit") ?? MAX_ROWS), MAX_ROWS);
      const out = reading
        ? await json(`select ${columns(params)} from ${id(path)} t ${where(params)} ${orderBy(params)} limit ${limit} offset ${Number(params.get("offset") ?? 0)}`)
        : await changed(method, path, params, prefer, body);
      if (!reading && !prefer.includes("return=representation")) return { status: method === "POST" ? 201 : 204 };
      const h = { "content-range": `*/${count}` };
      if (!(headers.accept ?? "").includes("vnd.pgrst.object")) return { status: method === "POST" ? 201 : 200, headers: h, body: out };
      const rows = JSON.parse(out);
      if (rows.length !== 1) throw fail(406, "PGRST116", "JSON object requested, multiple (or no) rows returned", `Results contain ${rows.length} rows`);
      return { status: 200, headers: h, body: JSON.stringify(rows[0]) };
    } catch (err) {
      const status = err.status ?? STATUS.find(([re]) => re.test(err.code ?? ""))?.[1] ?? 400;
      return { status, body: JSON.stringify({ code: err.code ?? "XX000", message: err.message, details: err.details ?? err.detail ?? null, hint: err.hint ?? null }) };
    }
  };

  async function changed(method, path, params, prefer, body) {
    const { rows } = await pg.query(`with t as (${write(method, path, params, prefer, body)}) select coalesce((select json_agg(x) from (select ${columns(params)} from t) x), '[]')::text as j`);
    return rows[0].j;
  }
}

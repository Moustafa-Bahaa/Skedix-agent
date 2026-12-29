/**
 * npm run local: the whole app on this computer, with nothing to sign up for or install.
 * A Postgres in .local/, a pretend Meta, and the app itself, on made-up data.
 *   npm run local -- --reset   starts over with a new database
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`محتاج Node 24. اللي عندك ${process.version}. نزّله من https://nodejs.org وشغّل الأمر تاني.`);
  process.exit(1);
}
const { openDatabase } = await import("./database.mjs");
const { createRest } = await import("./rest.mjs");
const { createAuth } = await import("./auth.mjs");
const { createMeta } = await import("./meta.mjs");
const { fakeModel } = await import("./model.mjs");
const { COMMENTS, LOGIN, seed } = await import("./seed.mjs");

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = `${root}.local`;
const APP_PORT = Number(process.env.PORT ?? 3000);
const PORT = Number(process.env.LOCAL_PORT ?? 54321);
const app = `http://localhost:${APP_PORT}`;
const backend = `http://127.0.0.1:${PORT}`;
const PANEL_ORIGINS = [backend, `http://localhost:${PORT}`];

// The port comes first: it also makes sure that only one copy uses the database.
let handle = () => ({ status: 503, body: { error: "starting" } });
const server = createServer(async (req, res) => {
  const cors = req.headers.origin === app ? { "access-control-allow-origin": app, "access-control-allow-headers": "*, authorization", "access-control-allow-methods": "GET,POST,PUT" } : {};
  if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
  let out;
  try {
    let text = "";
    for await (const chunk of req.setEncoding("utf8")) text += chunk;
    out = await handle(req, new URL(req.url, backend), text);
  } catch (err) {
    out = { status: 500, body: { error: err.message } };
  }
  const plain = typeof out.body === "string" || out.body === undefined;
  res.writeHead(out.status ?? 200, { "content-type": "application/json; charset=utf-8", ...cors, ...out.headers }).end(plain ? out.body : JSON.stringify(out.body));
});
await new Promise((ok) => {
  server.once("error", (err) => {
    console.error(err.code === "EADDRINUSE" ? `النسخة المحلية شغالة بالفعل: ${backend}` : err.message);
    process.exit(1);
  });
  server.listen(PORT, "127.0.0.1", ok);
});

if (process.argv.includes("--reset")) rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const secretsFile = `${dir}/secrets.json`;
if (!existsSync(secretsFile)) {
  const s = () => randomBytes(24).toString("hex");
  writeFileSync(secretsFile, JSON.stringify({ token: s(), app: s(), verify: s(), cron: s(), auth: s() }));
}
const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));

console.log("بجهّز قاعدة البيانات...");
const { pg, added } = await openDatabase(`${dir}/db`);
if (added.length) console.log(`اتضاف ${added.length} من ملفات قاعدة البيانات.`);
const { userId, fresh } = await seed(pg, secrets.token);
const rest = createRest(pg);
const auth = createAuth(secrets.auth, userId);
const meta = await createMeta(pg, { appSecret: secrets.app, appUrl: app });

// Only the model's key is taken from the person's own settings; everything else here is local.
const own = { ...(existsSync(`${root}.env.local`) ? parseEnv(readFileSync(`${root}.env.local`, "utf8")) : {}), ...process.env };
const provider = own.AI_PROVIDER === "claude" && own.ANTHROPIC_API_KEY ? "claude" : "gemini";
const ai = provider === "claude" || own.GEMINI_API_KEY ? "real" : "fake";

async function run(what) {
  const res = await fetch(`${app}/api/cron/${what === "daily" ? "daily" : "sync"}`, { headers: { authorization: `Bearer ${secrets.cron}` } });
  if (!res.ok) throw new Error(`${what}: ${res.status}`);
  return res.json();
}

const panel = {
  "GET /": () => ({ headers: { "content-type": "text/html; charset=utf-8" }, body: readFileSync(new URL("panel.html", import.meta.url), "utf8") }),
  "GET /panel/state": async () => ({ body: { app, login: LOGIN, ai, sending: meta.state.sending, sent: await meta.sent() } }),
  "POST /panel/write": async (b) => {
    if (!["facebook", "instagram"].includes(b.platform) || !["comment", "message"].includes(b.kind) || !b.person?.trim() || !b.text?.trim()) return { status: 400, body: { error: "ناقص بيانات" } };
    await meta.write({ platform: b.platform, kind: b.kind, person: b.person.trim(), text: b.text.trim() });
    return { body: { ok: true } };
  },
  "POST /panel/run": async (b) => ({ body: await run(b.what) }),
  "POST /panel/sending": (b) => {
    meta.state.sending = b.value === "reject" ? "reject" : "ok";
    return { body: { ok: true } };
  },
};

handle = async (req, url, text) => {
  const { method, headers } = req;
  const path = url.pathname;
  const after = (prefix) => path.slice(prefix.length);
  if (path.startsWith("/rest/v1/")) return rest(method, after("/rest/v1/"), url.searchParams, headers, text);
  if (path.startsWith("/auth/v1/")) return auth(method, after("/auth/v1/"), url.searchParams, headers, text);
  if (path.startsWith("/meta/")) return meta.graph(method, after("/meta/").replace(/^v[\d.]+\/?/, ""), url.searchParams, headers["content-type"] ?? "", text);
  if (path.startsWith("/telegram/")) return { body: { ok: true, result: {} } };
  if (path.startsWith("/model/")) return { body: fakeModel(JSON.parse(text)) };
  // The panel can write, so another site open in the same browser must not be able to use it.
  if (method === "POST" && !PANEL_ORIGINS.includes(headers.origin)) return { status: 403, body: { error: "forbidden" } };
  const page = panel[`${method} ${path}`];
  return page ? page(text ? JSON.parse(text) : {}) : { status: 404, body: { error: "not found" } };
};

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [next, "dev", "-p", String(APP_PORT), "-H", "localhost"], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit"],
  env: {
    ...process.env,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${new URL("guard.mjs", import.meta.url).href}`.trim(),
    NEXT_TELEMETRY_DISABLED: "1",
    LOCAL_BACKEND: backend,
    LOCAL_AI: ai,
    // These win over .env.local, so real settings in that file are never used here.
    SUPABASE_URL: backend, NEXT_PUBLIC_SUPABASE_URL: backend, SUPABASE_SERVICE_ROLE_KEY: "local", NEXT_PUBLIC_SUPABASE_ANON_KEY: "local",
    TOKEN_ENCRYPTION_KEY: secrets.token, META_APP_ID: "local", META_APP_SECRET: secrets.app, META_WEBHOOK_VERIFY_TOKEN: secrets.verify, META_LOGIN_CONFIG_ID: "",
    SIGNUPS_OPEN: "true", CRON_SECRET: secrets.cron, TELEGRAM_BOT_TOKEN: "", TELEGRAM_BOT_USERNAME: "", TELEGRAM_WEBHOOK_SECRET: "",
    AI_PROVIDER: provider,
    ...(ai === "fake" ? { GEMINI_API_KEY: "local" } : {}),
    AGENT_PLAYGROUND: "on", // made-up messages and a stand-in for the model: there is nothing here to protect
    // The pretend model may work. A real one only if .env.local says so.
    PROCESSING_MODE: own.PROCESSING_MODE ?? (ai === "fake" ? "full" : "observe"),
  },
});

let closing = false;
async function close(code = 0) {
  if (closing) return;
  closing = true;
  child.kill();
  server.close();
  await pg.close().catch(() => {});
  process.exit(code);
}
child.on("exit", (code) => close(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => close());

for (let i = 0; ; i++) {
  if (await fetch(`${app}/api/health`).then((r) => r.ok, () => false)) break;
  if (i > 120) {
    console.error("الموقع مفتحش.");
    await close(1);
  }
  await new Promise((r) => setTimeout(r, 500));
}
console.log(`\n  لوحة التجربة: ${backend}\n  الموقع:        ${app}\n  الدخول:        ${LOGIN.email} / ${LOGIN.password}\n  الذكاء الاصطناعي: ${ai === "real" ? "حقيقي" : "وهمي"}\n  للإيقاف: Ctrl+C\n`);

const quietly = (work) => work.catch((err) => console.error("[local]", err.message));
if (fresh) for (const c of COMMENTS) await quietly(meta.write(c));
setInterval(() => quietly(run("sync")), 5 * 60_000);

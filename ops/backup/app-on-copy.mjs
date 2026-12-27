/**
 * Runs the app on this computer against a restored copy of the database, with real sign-in, to see
 * that the backup is enough to work from. Needs COPY_URL, COPY_PUBLISHABLE_KEY and COPY_SECRET_KEY
 * in the environment (app-on-copy.sh asks for them); writes none of them down.
 *
 * Refuses a database that still holds a page token or a Telegram chat, or has no migration 0014:
 * production has the first, so this can't be pointed at it by mistake. Starts no scheduled work.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const fail = (why) => {
  console.error(`✗ ${why}`);
  process.exit(1);
};
const { COPY_URL, COPY_PUBLISHABLE_KEY, COPY_SECRET_KEY } = process.env;
if (!COPY_URL || !COPY_PUBLISHABLE_KEY || !COPY_SECRET_KEY) fail("ناقص COPY_URL أو COPY_PUBLISHABLE_KEY أو COPY_SECRET_KEY");
const root = fileURLToPath(new URL("../..", import.meta.url));
const PORT = process.env.PORT ?? "3000";
const app = `http://localhost:${PORT}`;

/** How many rows match, without reading any. */
async function count(path) {
  const headers = { apikey: COPY_SECRET_KEY, prefer: "count=exact", range: "0-0", ...(COPY_SECRET_KEY.startsWith("ey") ? { authorization: `Bearer ${COPY_SECRET_KEY}` } : {}) };
  const res = await fetch(`${COPY_URL}/rest/v1/${path}`, { headers }).catch((err) => fail(`مقدرتش أوصل للمشروع: ${err.cause?.code ?? err.message}`));
  if (!res.ok) fail(`المشروع رفض: ${res.status} (${(await res.json().catch(() => ({}))).message ?? "المفتاح السري غلط؟"})`);
  return Number(res.headers.get("content-range")?.split("/")[1]);
}
if ((await count("channels?select=id&or=(access_token.not.is.null,status.neq.disconnected)")) !== 0) fail("القاعدة دي لسه فيها صفحة مربوطة أو توكن. شغّل make-safe.sql على النسخة الأول. لو ده الإنتاج، وقف هنا.");
if ((await count("workspaces?select=id&or=(telegram_chat_id.not.is.null,auto_reply_enabled.is.true)")) !== 0) fail("القاعدة دي لسه مربوطة بتليجرام، أو الرد التلقائي شغال فيها.");
await count("comment_actions?select=id"); // migration 0014 is there
console.log(`✓ النسخة آمنة: ${await count("conversations?select=id")} محادثة، ومفيش توكنات`);

const log = join(tmpdir(), `skedix-copy-blocked-${process.pid}.log`);
rmSync(log, { force: true });
const secret = () => randomBytes(24).toString("hex");
const env = {
  // Not this shell's settings: only what is written here, and what a program needs to run at all.
  ...Object.fromEntries(["PATH", "HOME", "USER", "TMPDIR", "LANG", "TERM", "SHELL"].filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
  NODE_OPTIONS: `--import=${new URL("isolate.mjs", import.meta.url).href}`,
  NEXT_TELEMETRY_DISABLED: "1", COPY_URL, COPY_BLOCKED_LOG: log,
  SUPABASE_URL: COPY_URL, NEXT_PUBLIC_SUPABASE_URL: COPY_URL, SUPABASE_SERVICE_ROLE_KEY: COPY_SECRET_KEY, NEXT_PUBLIC_SUPABASE_ANON_KEY: COPY_PUBLISHABLE_KEY,
  // Made up for this run. Nothing outside knows them.
  TOKEN_ENCRYPTION_KEY: secret(), META_APP_ID: "copy", META_APP_SECRET: secret(), META_WEBHOOK_VERIFY_TOKEN: secret(), CRON_SECRET: secret(),
  AI_PROVIDER: "gemini", GEMINI_API_KEY: "copy", TELEGRAM_BOT_TOKEN: "", TELEGRAM_BOT_USERNAME: "", TELEGRAM_WEBHOOK_SECRET: "",
};
// Next reads these files by itself, and a real one would bring real settings along.
for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) if (existsSync(join(root, f))) fail(`فيه ملف ${f} في الفولدر ده. شغّل من نسخة نضيفة من الكود.`);
if (await fetch(app).then(() => true, () => false)) fail(`فيه برنامج تاني شغال على ${app}. اقفله، أو شغّل بـ PORT=3111`);
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
console.log("ببني التطبيق (دقيقة أو اتنين)...");
const built = spawnSync(process.execPath, [next, "build"], { cwd: root, env, encoding: "utf8", maxBuffer: 1 << 26 });
if (built.status !== 0) fail(`البناء فشل\n${`${built.stdout}${built.stderr}`.slice(-3000)}`);
const child = spawn(process.execPath, [next, "start", "-p", PORT, "-H", "localhost"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
const report = () => {
  const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => l.split(" ")[1]) : [];
  const by = Object.entries(Object.groupBy?.(lines, (x) => x) ?? {}).map(([h, x]) => `${h} ×${x.length}`);
  console.log(`\nاتصالات بره النسخة اتمنعت: ${lines.length}${by.length ? ` (${by.join("، ")})` : ""}`);
};
const close = () => (child.kill(), report(), process.exit(0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, close);
child.on("exit", (code) => (report(), process.exit(code ?? 1)));
for (let i = 0; !(await fetch(`${app}/login`).then((r) => r.ok, () => false)); i++) {
  if (i > 60) (child.kill(), fail("التطبيق مفتحش"));
  await new Promise((r) => setTimeout(r, 500));
}
console.log(`\n✓ شغال على النسخة: ${app}/login\n  ادخل بنفس إيميل وكلمة سر الموقع. للإيقاف: Ctrl+C`);

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The app on a restored copy (ops/backup/isolate.mjs): nothing it does may leave this computer or the copy. */
function run(code: string) {
  const log = join(mkdtempSync(join(tmpdir(), "copy-")), "blocked.log");
  const out = spawnSync(process.execPath, ["--import", "./ops/backup/isolate.mjs", "--input-type=module", "-e", code], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, COPY_URL: "https://copy.example.com", COPY_BLOCKED_LOG: log } as unknown as NodeJS.ProcessEnv,
  });
  return { out: out.stdout.trim(), err: out.stderr, log: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

describe("taking the tokens out of a copy", () => {
  it("is one statement that asks the database which one it is before it changes anything", () => {
    const sql = readFileSync("ops/backup/make-safe.sql", "utf8").replace(/^--.*$/gm, "");
    const [before, block] = sql.split("do $$");
    expect(before).not.toMatch(/\bupdate\b/i);
    expect(sql.split("do $$")).toHaveLength(2);
    expect(block.indexOf("pg_control_system()")).toBeLessThan(block.search(/\bupdate public\./));
    expect(block.lastIndexOf("raise exception")).toBeLessThan(block.search(/\bupdate public\./));
    expect(block.split("end $$;")[1]).not.toMatch(/\bupdate\b/i);
  });
});

describe("the app on a restored copy", () => {
  it("can't reach Meta, Telegram, a model or an address, by any way out", () => {
    const { out, err, log } = run(`
      import https from "node:https"; import net from "node:net";
      const say = (p) => p.then(() => "out", (e) => (/a call to .* was stopped/.test(e.message) ? "stopped" : e.message));
      const on = (start) => new Promise((ok, no) => start(ok).on("error", no));
      console.log((await Promise.all([
        say(fetch("https://graph.facebook.com/me?access_token=made-up")),
        say(fetch(new Request("https://api.telegram.org/x", { method: "POST" }))),
        say(on((ok) => https.get("https://generativelanguage.googleapis.com/", ok))),
        say(on((ok) => net.connect(443, "192.0.2.1", ok))),
        say(on((ok) => net.connect({ host: "192.0.2.1", port: 443 }, ok))),
      ])).join(" "));`);
    expect(out, err).toBe("stopped stopped stopped stopped stopped");
    expect(log).toContain("graph.facebook.com");
    expect(log).not.toContain("made-up"); // names only: an address may carry a token
  });

  it("still reaches this computer, and tells the browser to stay in too", () => {
    const { out, err } = run(`
      import http from "node:http";
      const s = http.createServer((q, r) => (q.url === "/away" ? r.writeHead(302, { location: "/" }).end() : (r.statusCode = 307, r.setHeader("location", "https://www.facebook.com/dialog"), r.end())));
      await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
      const at = "http://127.0.0.1:" + s.address().port;
      const a = await fetch(at + "/away", { redirect: "manual" }), b = await fetch(at + "/", { redirect: "manual" });
      console.log(a.status, b.status, b.headers.get("location"), b.headers.get("content-security-policy").includes("default-src 'self'"));
      s.close();`);
    expect(out, err).toBe("302 403 null true");
  });
});

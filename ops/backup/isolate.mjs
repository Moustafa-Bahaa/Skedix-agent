/**
 * Loaded before anything else into the app that runs on a restored copy (`node --import`, see
 * app-on-copy.mjs). Whatever the code or the settings say, this process can reach the copy's own
 * host and this computer, and nothing else: no Meta, no Telegram, no model, no production database.
 */
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const allowed = new Set([...LOCAL, new URL(process.env.COPY_URL).hostname]);
const stop = (host) => {
  // Only the name: an address may carry a token.
  appendFileSync(process.env.COPY_BLOCKED_LOG, `${new Date().toISOString()} ${host}\n`);
  return Object.assign(new TypeError(`copy: a call to ${host} was stopped`), { code: "ENOTFOUND" });
};

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const { protocol, hostname } = new URL(input instanceof Request ? input.url : String(input));
  // data: and blob: are in memory: nothing goes anywhere.
  return protocol === "data:" || protocol === "blob:" || allowed.has(hostname) ? realFetch(input, init) : Promise.reject(stop(hostname || protocol));
};

// And below it, for whatever doesn't use fetch: a name that isn't allowed is never looked up...
const lookup = dns.lookup;
dns.lookup = (host, options, done) => {
  const back = typeof options === "function" ? options : done;
  if (allowed.has(host) || !host) return lookup(host, options, done);
  process.nextTick(back, stop(host));
};
const find = dns.promises.lookup;
dns.promises.lookup = (host, options) => (allowed.has(host) ? find.call(dns.promises, host, options) : Promise.reject(stop(host)));
// ...and a bare address elsewhere is never connected to.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guarded(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" && first ? first.host : typeof args[1] === "string" ? args[1] : undefined;
  if (host && net.isIP(host) && !allowed.has(host) && !first?.lookup) {
    process.nextTick(() => this.destroy(stop(host)));
    return this;
  }
  return connect.apply(this, args);
};

// The browser is told the same: a customer's picture lives on Meta's servers, and the page would
// load it from there. And no answer may send the browser outside (connecting a page starts with one).
const own = [...LOCAL].filter((h) => h !== "::1").map((h) => `http://${h}:*`).join(" ") + ` ${new URL(process.env.COPY_URL).origin}`;
const policy = `default-src 'self' 'unsafe-inline' data: blob: ${own}`;
const writeHead = http.ServerResponse.prototype.writeHead;
http.ServerResponse.prototype.writeHead = function guarded(...args) {
  if (this.headersSent) return writeHead.apply(this, args);
  const to = this.getHeader("location");
  const host = to && URL.canParse(String(to)) ? new URL(String(to)).hostname : null;
  if (host && !allowed.has(host)) {
    stop(host);
    this.removeHeader("location");
    args = [403];
  }
  this.appendHeader("Content-Security-Policy", policy);
  return writeHead.apply(this, args);
};

import { createHmac, timingSafeEqual } from "node:crypto";
import { LOGIN } from "./seed.mjs";

/** The calls of Supabase Auth that signing in needs, for the one person there is. */
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const HOUR = 3600;

export function createAuth(secret, userId) {
  const user = { id: userId, aud: "authenticated", role: "authenticated", email: LOGIN.email, app_metadata: { provider: "email" }, user_metadata: {}, identities: [], created_at: "2026-01-01T00:00:00Z" };
  const mac = (s) => createHmac("sha256", secret).update(s).digest("base64url");
  const token = (ttl) => {
    const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: userId, aud: "authenticated", role: "authenticated", email: LOGIN.email, session_id: userId, exp: Math.floor(Date.now() / 1000) + ttl })}`;
    return `${head}.${mac(head)}`;
  };
  const valid = (t) => {
    const [h, p, s] = String(t).split(".");
    const want = Buffer.from(mac(`${h}.${p}`));
    const got = Buffer.from(s ?? "");
    return want.length === got.length && timingSafeEqual(want, got) && JSON.parse(Buffer.from(p, "base64url")).exp > Date.now() / 1000;
  };
  const session = () => ({ access_token: token(HOUR), token_type: "bearer", expires_in: HOUR, expires_at: Math.floor(Date.now() / 1000) + HOUR, refresh_token: token(90 * 24 * HOUR), user });
  const bad = (msg, code) => ({ status: 400, body: { code: 400, error_code: code, msg } });

  return function handle(method, path, params, headers, text) {
    if (path === `admin/users/${userId}` && method === "GET") return { status: 200, body: user };
    if (path === "logout") return { status: 204 };
    if (path === "user" && method === "GET") return valid(headers.authorization?.replace(/^Bearer /i, "")) ? { status: 200, body: user } : { status: 401, body: { code: 401, error_code: "bad_jwt", msg: "invalid token" } };
    if (path === "token") {
      const b = JSON.parse(text || "{}");
      if (params.get("grant_type") === "refresh_token") return valid(b.refresh_token) ? { status: 200, body: session() } : bad("Invalid Refresh Token", "refresh_token_not_found");
      if (b.email === LOGIN.email && b.password === LOGIN.password) return { status: 200, body: session() };
      return bad("Invalid login credentials", "invalid_credentials");
    }
    return bad("النسخة المحلية فيها حساب واحد جاهز. ارجع لصفحة التجربة وخد بياناته.", "local");
  };
}

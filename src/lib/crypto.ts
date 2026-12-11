import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Page tokens are stored encrypted (AES-256-GCM). The key is derived from
 * TOKEN_ENCRYPTION_KEY, so changing that variable makes stored tokens unreadable:
 * every channel would have to be connected again.
 * Format: v1.<iv>.<tag>.<ciphertext>, each part base64url.
 */
function key(secret: string) {
  return createHash("sha256").update(secret, "utf8").digest();
}

export function encryptSecret(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecret(sealed: string, secret: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || data === undefined) throw new Error("Unknown token format");
  const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/** Short random code for links (Telegram connect, OAuth state). */
export function randomCode(bytes = 16): string {
  return randomBytes(bytes).toString("base64url");
}

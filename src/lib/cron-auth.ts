import { timingSafeEqual } from "node:crypto";

/** Vercel sends "Authorization: Bearer <CRON_SECRET>". No secret set means no access. */
export function isCronAuthorized(header: string | null, secret: string): boolean {
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

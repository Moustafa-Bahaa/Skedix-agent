import { sameText } from "./crypto";

/** Vercel sends "Authorization: Bearer <CRON_SECRET>". No secret set means no access. */
export const isCronAuthorized = (header: string | null, secret: string): boolean => Boolean(secret) && sameText(header, `Bearer ${secret}`);

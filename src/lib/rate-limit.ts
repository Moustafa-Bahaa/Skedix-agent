import { createHmac } from "node:crypto";
import { tokenEncryptionKey } from "@/config";
import { AppError } from "@/shared/errors";
import { log } from "@/shared/log";
import { check, db } from "./db";

/**
 * How often one person, workspace or address may ask for something. Counted in the database
 * (migration 0013), because every server sees only its own part of the traffic.
 * When it can't be counted the request goes through: this guards the bill, not the data.
 */
const MINUTE = 60;
export const LIMITS = {
  waitlist: { max: 5, seconds: 10 * MINUTE },
  assist: { max: 40, seconds: 10 * MINUTE },
  redraft: { max: 40, seconds: 10 * MINUTE },
  captions: { max: 30, seconds: 60 * MINUTE },
  plan: { max: 10, seconds: 60 * MINUTE },
  report: { max: 5, seconds: 60 * MINUTE },
  import: { max: 12, seconds: 60 * MINUTE },
  workspace: { max: 10, seconds: 24 * 60 * MINUTE },
} as const;

export async function limitRate(what: keyof typeof LIMITS, who: string): Promise<void> {
  const { max, seconds } = LIMITS[what];
  let hits: number;
  try {
    hits = check(await db().rpc("count_hit", { p_key: `${what}:${who}`, p_window_seconds: seconds })) as number;
  } catch (err) {
    return log.error("[limit] not counted:", err, { what });
  }
  if (hits <= max) return;
  log.warn("[limit] reached", { what, hits });
  throw new AppError(429, "طلبات كتير في وقت قصير. استنى شوية وجرّب تاني.", "rate_limited");
}

/** Someone who isn't signed in, by address. Only a one-way code of it is kept. The host puts the real address first. */
export function visitor(req: Request): string {
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  return createHmac("sha256", tokenEncryptionKey()).update(ip).digest("base64url").slice(0, 22);
}

export async function purgeRateLimits() {
  check(await db().from("rate_limits").delete().lt("window_start", new Date(Date.now() - 2 * 86400_000).toISOString()));
}

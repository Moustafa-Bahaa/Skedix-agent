import { after, NextResponse, type NextRequest } from "next/server";
import { messageLifecycleConfig, metaConfig } from "@/config";
import { sameText } from "@/lib/crypto";
import { readWebhook, verifySignature, webhookDiagnostics } from "@/lib/meta/webhook";
import { traced } from "@/lib/route";
import { AppError, DatabaseError, ERROR_CODES } from "@/shared/errors";
import { applyDeletions, refuseDeletion, takeDeletion } from "@/modules/events/deletions";
import { dispatch, receive, reject, type Received } from "@/modules/events/engine";
import { log } from "@/shared/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The work after the answer (AI + database) counts toward this limit (Vercel Hobby max: 300s).
export const maxDuration = 300;

/** Meta calls this once when you save the webhook URL in the app dashboard. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && sameText(p.get("hub.verify_token"), metaConfig().webhookVerifyToken)) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/**
 * Comments and private messages for every connected account arrive here.
 * Each event is stored first; only then does Meta get its 200. If one can't be stored we
 * answer 500, so Meta delivers it again (stored ones are skipped as duplicates). The slow
 * part (classify, draft, maybe auto-reply) runs after the answer, in the same function call.
 */
export const POST = traced("webhook", async (req: NextRequest) => {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), metaConfig().appSecret)) {
    return new NextResponse("Bad signature", { status: 401 }); // traced() already records the status
  }
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch {
    log.error("[webhook] invalid JSON", undefined, { received: 1, verified: 1 });
    return new NextResponse("Bad JSON", { status: 400 });
  }
  // Only fixed classes and allowlisted codes, never error.message/stack or provider/customer data.
  // Keep the first failure per stage; counts cover the whole request.
  const safeFailure = (err: unknown) => {
    if (err instanceof DatabaseError) {
      const known = ["23505", "23503", "23514", "23502", "40001", "40P01", "55P03", "57014", "42501", "42P01", "42703", "08006", "PGRST000", "PGRST001", "PGRST002", "PGRST003"];
      return { kind: "database", code: known.includes(err.code ?? "") ? err.code! : "other" };
    }
    if (err instanceof AppError) return { kind: "application", code: ERROR_CODES.includes(err.errorCode) ? err.errorCode : "other" };
    const status = (err as { status?: unknown } | null)?.status;
    return { kind: err instanceof Error ? "error" : "unknown", code: typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599 ? String(status) : "other" };
  };
  const diagnostics = webhookDiagnostics();
  const { events, invalid, deletions } = readWebhook(payload, diagnostics);
  const ready: Extract<Received, { row: unknown }>[] = [];
  const intake = { unknownAccount: 0, noWorkspace: 0, duplicate: 0, deleted: 0, invalidIntake: 0,
    stored: 0, storageFailed: 0, rejectionLogFailed: 0 };
  let storageError: ReturnType<typeof safeFailure> | undefined;
  let rejectionError: ReturnType<typeof safeFailure> | undefined;
  for (const bad of invalid) {
    try { await reject(bad, "webhook"); }
    catch (err) { intake.rejectionLogFailed++; rejectionError ??= safeFailure(err); }
  }
  for (const ev of events) {
    try {
      const result = await receive(ev, "webhook");
      switch (result.skipped) {
        case "unknown account": intake.unknownAccount++; break;
        case "no workspace": intake.noWorkspace++; break;
        case "duplicate": intake.duplicate++; break;
        case "deleted": intake.deleted++; break;
        case "late": intake.stored++; break; // in the inbox, with nothing to do
        case "invalid": intake.invalidIntake++; break;
        default: intake.stored++; ready.push(result); break;
      }
    } catch (err) { intake.storageFailed++; storageError ??= safeFailure(err); }
  }
  // Counted, and nothing else, until MESSAGE_DELETION_INTAKE is on.
  const erased = { deletionNotices: deletions.length, deletionsTaken: 0, deletionsRefused: 0, deletionsFailed: 0 };
  const toErase = new Set<string>();
  if (messageLifecycleConfig().deletionIntake) {
    for (const { platform, accountId, read } of deletions) {
      try {
        if (read.kind === "invalid") { await refuseDeletion(platform, accountId, read.reason); erased.deletionsRefused++; continue; }
        const r = await takeDeletion(read.event);
        r.channels.forEach((id) => toErase.add(id));
        erased.deletionsTaken++;
        erased.deletionsRefused += r.refused;
      } catch (err) { erased.deletionsFailed++; storageError ??= safeFailure(err); }
    }
  }
  const fields = { received: 1, verified: 1, ...diagnostics, ...intake, ...erased, dispatchScheduled: ready.length,
    storageErrorKind: storageError?.kind, storageErrorCode: storageError?.code,
    rejectionErrorKind: rejectionError?.kind, rejectionErrorCode: rejectionError?.code };
  if (intake.storageFailed || intake.rejectionLogFailed || erased.deletionsFailed) log.error("[webhook] intake summary", undefined, fields);
  else log.info("[webhook] intake summary", fields);
  // Before the messages of the same call are worked on: one of them may be the one that is gone.
  if (toErase.size) after(async () => { await applyDeletions(Date.now() + 60_000, [...toErase]).catch((err) => log.error("[webhook] deletions wait for the next sync", undefined, { code: safeFailure(err).code })); });
  if (ready.length) {
    after(async () => {
      let dispatched = 0;
      let dispatchFailed = 0;
      let dispatchError: ReturnType<typeof safeFailure> | undefined;
      for (const received of ready) {
        try { await dispatch(received); dispatched++; }
        catch (err) { dispatchFailed++; dispatchError ??= safeFailure(err); }
      }
      const fields = { dispatched, dispatchFailed, dispatchErrorKind: dispatchError?.kind, dispatchErrorCode: dispatchError?.code };
      if (dispatchFailed) log.error("[webhook] dispatch summary", undefined, fields);
      else log.info("[webhook] dispatch summary", fields);
    });
  }
  // Acknowledged includes skipped events, as in the existing response contract.
  const failed = intake.storageFailed + erased.deletionsFailed;
  if (failed) return NextResponse.json({ received: events.length - intake.storageFailed, failed }, { status: 500 });
  return NextResponse.json({ received: events.length });
});

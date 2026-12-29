import { REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { AppError, certainlyNotSent, ConflictError, PageNotLiveError, PlatformError } from "@/shared/errors";
import { log, redact } from "@/shared/log";
import type { ChannelRow, CommentActionRow, ConversationRow, WorkspaceRow } from "@/shared/types";
import { getConversation, lastCommentAction, listCommentActions, logAction, moveCommentAction, settleConversation, startCommentAction } from "./db";
import { dropPendingDraft } from "./drafts";
import { insist, SEND_LEASE_MS } from "./outbound";
import { requirePerson } from "./processing-mode";

/**
 * The only way a comment gets hidden. As with replies (outbound.ts), the record comes first:
 *
 *   pending -> succeeded | failed | unknown
 *
 * Without a record nothing is asked of the platform. "succeeded" is written only when the
 * platform said so. What it never answered is "unknown", until the platform is seen to have hidden it.
 */

/** How long the sync keeps asking the platform about an unknown one. */
const LOOK_FOR_MS = 24 * 60 * 60_000;
/** Before this, "not hidden" may only mean that the platform is still at it. */
const SETTLE_MS = 2 * 60_000;

/** Whether it was hidden isn't known: not a success, and not certainly a failure. */
export class UnknownHideError extends PlatformError {
  override readonly errorCode = "hide_unknown" as const;
  constructor() {
    super("الاتصال بميتا اتقطع ومش عارفين الكومنت اتخفى ولا لأ. هنتأكد لوحدنا، أو اضغط إخفاء تاني.", { certainlyNotSent: false });
  }
}

const now = () => new Date().toISOString();
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const inProgress = () => new ConflictError("الكومنت ده بيتخفي دلوقتي. استنى شوية وحدّث الصفحة.", "hide_in_progress");

export interface HideRequest {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  commentId: string;
  actor: string | null;
}

/** Hides a comment, once. Asked again when it is hidden already, it changes nothing. Throws unless the comment is known to be hidden. */
export async function hideOnce({ ws, channel, conv, commentId, actor }: HideRequest): Promise<void> {
  requirePerson(Boolean(actor));
  const recorded = <T>(work: Promise<T>) =>
    work.catch((err) => {
      if (err instanceof PageNotLiveError) throw err;
      log.error("[hide] not recorded, so not done:", err);
      throw new AppError(503, "معرفناش نسجل العملية، فمخفيناش الكومنت. جرّب تاني بعد شوية.", "hide_not_recorded");
    });

  let last = await recorded(lastCommentAction(ws.id, commentId));
  if (last?.status === "pending") {
    if (Date.parse(last.started_at) > Date.now() - SEND_LEASE_MS) throw inProgress();
    last = (await recorded(interrupted(last))) ?? last;
  }
  if (last?.status === "succeeded") {
    if (!last.finalized_at) return finalize(ws, last);
    // Hidden, and still closed for that reason. If someone opened it again, they mean it to be hidden again.
    if ((await getConversation(conv.id)).decision_reason === REASON.hiddenByOwner) return;
  }
  if (last?.status === "unknown" && (await look(ws, channel, last))) return;

  const a = await recorded(
    startCommentAction({
      workspace_id: ws.id, channel_id: channel.id, conversation_id: conv.id, platform: channel.platform, page_external_id: channel.external_id,
      comment_id: commentId, attempt: (last?.attempt ?? 0) + 1, actor_user_id: actor,
    }),
  );
  if (!a) throw inProgress(); // the other request has this attempt

  try {
    await platformOf(channel).hideComment(channel, commentId);
  } catch (err) {
    const definite = certainlyNotSent(err);
    // If even this can't be saved the row stays "pending": the sync finds it, and asks the platform.
    await insist(() => moveCommentAction(a.id, "pending", { status: definite ? "failed" : "unknown", error: redact(String(err)), finished_at: now() })).catch((e) => log.error("[hide] could not record the outcome:", e));
    if (definite) throw err;
    log.warn("[hide] outcome unknown", { action: a.id });
    throw new UnknownHideError();
  }

  // The platform said yes. Until our record says so too, the person hears exactly that much.
  let done: CommentActionRow | null;
  try {
    done = await insist(() => moveCommentAction(a.id, "pending", { status: "succeeded", error: null, finished_at: now() }));
  } catch (err) {
    log.error("[hide] hidden, but not recorded; the next sync completes it:", err);
    throw new AppError(500, "ميتا أكدت إن الكومنت اتخفى، بس معرفناش نسجل ده عندنا. هيتسجل لوحده بعد شوية.", "hide_unsaved");
  }
  if (done) await finalize(ws, done).catch((err) => log.error("[hide] recorded, but the inbox isn't in line yet; the next sync completes it:", err));
}

/** Nobody is working on it any more, and how it ended was never written down. */
const interrupted = (a: CommentActionRow) => moveCommentAction(a.id, "pending", { status: "unknown", error: "interrupted while hiding", finished_at: now() });

/** Brings the inbox and the log in line with a hidden comment. Every step can be repeated. */
async function finalize(ws: WorkspaceRow, a: CommentActionRow) {
  await dropPendingDraft(a.conversation_id);
  // Left alone if the person wrote again after this began.
  await settleConversation(a.conversation_id, a.started_at, { status: "ignored", error: null, decision_reason: REASON.hiddenByOwner });
  // The log line shares the record's id, so it is written once.
  await logAction(ws, "hide_comment", a.conversation_id, { platform: a.platform, page: a.page_external_id, comment: a.comment_id, actor: a.actor_user_id, attempt: a.attempt }, a.id);
  await moveCommentAction(a.id, "succeeded", { finalized_at: now() });
}

/** Asks the platform about an unknown one. True: it is hidden, and on record as such. Not being able to tell changes nothing. */
async function look(ws: WorkspaceRow, channel: ChannelRow, a: CommentActionRow): Promise<boolean> {
  const hidden = await platformOf(channel).isCommentHidden(channel, a.comment_id).catch((err) => (log.warn("[hide] could not be checked", { action: a.id, why: String(err) }), null));
  if (hidden) {
    const seen = await insist(() => moveCommentAction(a.id, "unknown", { status: "succeeded", error: null }));
    if (seen) await finalize(ws, seen);
    return true;
  }
  if (hidden === false && Date.parse(a.finished_at ?? a.started_at) < Date.now() - SETTLE_MS) await moveCommentAction(a.id, "unknown", { status: "failed", error: "the platform shows that it is not hidden" });
  return false;
}

/** Settles what interrupted requests left on one channel. Runs with the sync. Never hides anything. */
export async function recoverHides(ws: WorkspaceRow, channel: ChannelRow, deadline = Date.now() + 10_000): Promise<number> {
  let settled = 0;
  const each = async (rows: CommentActionRow[], work: (a: CommentActionRow) => Promise<unknown>) => {
    for (const a of rows) {
      if (Date.now() > deadline) return;
      await work(a).then((r) => void (r && settled++), (err) => log.error(`[hide] ${a.id} not settled:`, err)); // the others must not wait for it
    }
  };
  await each(await listCommentActions(channel.id, "pending", { startedBefore: ago(SEND_LEASE_MS) }), interrupted);
  await each(await listCommentActions(channel.id, "succeeded", { notFinalized: true, startedBefore: ago(60_000) }), (a) => finalize(ws, a).then(() => true));
  await each(await listCommentActions(channel.id, "unknown", { startedAfter: ago(LOOK_FOR_MS) }), (a) => look(ws, channel, a));
  return settled;
}

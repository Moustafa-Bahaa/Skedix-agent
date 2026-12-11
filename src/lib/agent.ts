import { loadBrand } from "./brand";
import { classifyComment, draftReply } from "./ai/comments";
import { writeWeeklyReport } from "./ai/report";
import {
  commentStatsSince,
  countAutoRepliesSince,
  getComment,
  getReplyDraft,
  insertComment,
  insertReplyDraft,
  logAction,
  saveReport,
  updateComment,
  updateReplyDraft,
} from "./db";
import { env } from "./env";
import { getPostText, getRecentPosts, replyToComment } from "./meta/graph";
import type { IncomingComment } from "./meta/webhook";
import { decide, violatesBrand } from "./policy";

/**
 * Workflow for one new comment. The code controls every step; the model only
 * classifies and drafts. Nothing is posted unless the policy says so.
 */
export async function processComment(brandId: string, incoming: IncomingComment) {
  const brand = loadBrand(brandId);
  const row = await insertComment(brandId, incoming);
  if (!row) return { skipped: "duplicate" as const };

  try {
    const postText = await getPostText(incoming.platform, incoming.postId);
    await updateComment(row.id, { post_text: postText });

    const input = {
      platform: incoming.platform,
      text: incoming.text,
      authorName: incoming.authorName,
      postText,
    };
    const { data: cls } = await classifyComment(brand, input);
    await updateComment(row.id, { category: cls.category, faq_id: cls.faqId, classification: cls });

    // Decide before drafting: spam and complaints never get a draft.
    const pre = decide(cls, brand, { autoReplyEnabled: false, autoRepliesLastHour: 0 });
    if (pre.action === "ignore" || pre.action === "notify_only") {
      await updateComment(row.id, {
        status: pre.action === "ignore" ? "ignored" : "notify",
        decision_reason: pre.reason,
      });
      return { status: pre.action };
    }

    const reply = await draftReply(brand, input, cls);
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const decision = decide(cls, brand, {
      autoReplyEnabled: env().AUTO_REPLY_ENABLED,
      autoRepliesLastHour: await countAutoRepliesSince(brandId, hourAgo),
      replyConfidence: reply.data.confidence,
    });
    const blocked = violatesBrand(reply.data.reply, brand);

    const draft = await insertReplyDraft({
      comment_id: row.id,
      text: reply.data.reply,
      model: reply.model,
      confidence: reply.data.confidence,
    });

    if (decision.action === "auto_reply" && !blocked) {
      const sent = await replyToComment(incoming.platform, incoming.externalId, reply.data.reply);
      await updateReplyDraft(draft.id, {
        status: "sent",
        final_text: reply.data.reply,
        sent_reply_id: sent.id,
        decided_at: new Date().toISOString(),
      });
      await updateComment(row.id, { status: "auto_replied", decision_reason: decision.reason });
      await logAction(brandId, "auto_reply", row.id, {
        platform: incoming.platform,
        commentId: incoming.externalId,
        text: reply.data.reply,
        replyId: sent.id,
      });
      return { status: "auto_replied" as const };
    }

    await updateComment(row.id, {
      status: "pending_approval",
      decision_reason: blocked ? `held: ${blocked}` : decision.reason,
    });
    return { status: "pending_approval" as const };
  } catch (err) {
    await updateComment(row.id, { status: "error", error: String(err) }).catch(() => {});
    throw err;
  }
}

/** Called when the owner presses Approve (optionally after editing the text). */
export async function sendApprovedReply(draftId: string, editedText?: string) {
  const draft = await getReplyDraft(draftId);
  if (draft.status !== "pending") throw new Error(`Draft is already ${draft.status}`);
  const comment = await getComment(draft.comment_id);
  const text = (editedText ?? draft.text).trim();
  if (!text) throw new Error("Reply text is empty");

  try {
    const sent = await replyToComment(comment.platform, comment.external_id, text);
    await updateReplyDraft(draft.id, {
      status: "sent",
      final_text: text,
      sent_reply_id: sent.id,
      decided_at: new Date().toISOString(),
    });
    await updateComment(comment.id, { status: "replied" });
    await logAction(comment.brand_id, "approved_reply", comment.id, {
      platform: comment.platform,
      commentId: comment.external_id,
      text,
      edited: editedText !== undefined && editedText !== draft.text,
      replyId: sent.id,
    });
    return { ok: true as const, replyId: sent.id };
  } catch (err) {
    await updateReplyDraft(draft.id, { status: "failed", error: String(err) });
    throw err;
  }
}

export async function rejectReply(draftId: string) {
  const draft = await getReplyDraft(draftId);
  await updateReplyDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  await updateComment(draft.comment_id, { status: "rejected" });
}

/** Marks a flagged comment (complaint / job request) as handled by the owner. */
export async function dismissComment(commentId: string) {
  await updateComment(commentId, { status: "rejected", decision_reason: "handled by owner" });
}

export async function generateWeeklyReport(brandId: string) {
  const brand = loadBrand(brandId);
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 86400_000);
  const posts = await getRecentPosts(7);
  const commentStats = await commentStatsSince(brandId, start.toISOString());
  const { data, model } = await writeWeeklyReport(brand, posts, commentStats);
  return saveReport({
    brand_id: brandId,
    period_start: start.toISOString(),
    period_end: end.toISOString(),
    data: { commentStats, postCount: posts.length, posts },
    report: data,
    model,
  });
}

import { loadBrand } from "./brand";
import { classifyComment, draftReply } from "./ai/comments";
import { writeWeeklyReport } from "./ai/report";
import {
  commentStatsSince,
  countAutoRepliesSince,
  getComment,
  getCommentByExternalId,
  listErroredCommentsSince,
  listReports,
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
import { isReportDue } from "./schedule";
import type { CommentRow } from "./db";

/**
 * Workflow for one new comment. The code controls every step; the model only
 * classifies and drafts. Nothing is posted unless the policy says so.
 */
export async function processComment(brandId: string, incoming: IncomingComment) {
  const brand = loadBrand(brandId);
  let row = await insertComment(brandId, incoming);
  if (!row) {
    // Already stored. Only a comment whose earlier try failed is processed again;
    // anything else is a duplicate delivery from Meta.
    const existing = await getCommentByExternalId(incoming.platform, incoming.externalId);
    if (!existing || existing.status !== "error") return { skipped: "duplicate" as const };
    row = existing;
    await updateComment(row.id, { status: "new", error: null });
  }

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

function rowToIncoming(c: CommentRow): IncomingComment {
  return {
    platform: c.platform,
    externalId: c.external_id,
    postId: c.post_id,
    parentId: c.parent_id,
    authorId: c.author_id,
    authorName: c.author_name,
    text: c.text,
    createdAt: c.commented_at,
  };
}

/**
 * Tries again, one by one, the comments that failed in the last 2 days
 * (for example when the free AI plan hit its rate limit). Run by the daily cron.
 */
export async function retryFailedComments(brandId: string) {
  const since = new Date(Date.now() - 2 * 86400_000).toISOString();
  const failed = await listErroredCommentsSince(brandId, since);
  const results: Array<{ id: string; status: string }> = [];
  for (const c of failed) {
    try {
      const r = await processComment(brandId, rowToIncoming(c));
      results.push({ id: c.id, status: String("status" in r ? r.status : r.skipped) });
    } catch (err) {
      results.push({ id: c.id, status: `error: ${(err as Error).message}` });
    }
  }
  return results;
}

/**
 * Writes the weekly report if its scheduled time (REPORT_CRON in REPORT_TIMEZONE)
 * passed within the last 2 days and no report was written since. Safe to call
 * every day and more than once: a second call finds the report and does nothing.
 */
export async function runWeeklyReportIfDue(brandId: string, now = new Date()) {
  const e = env();
  const [latest] = await listReports(brandId, 1);
  const due = isReportDue({
    pattern: e.REPORT_CRON,
    tz: e.REPORT_TIMEZONE,
    now,
    lastReportAt: latest ? new Date(latest.created_at) : null,
  });
  if (!due.due) return { written: false as const, scheduledAt: due.scheduledAt.toISOString() };
  const report = await generateWeeklyReport(brandId);
  return { written: true as const, scheduledAt: due.scheduledAt.toISOString(), reportId: report.id };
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

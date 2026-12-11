import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import type { IncomingComment } from "./meta/webhook";
import type { Classification } from "./ai/comments";

let sb: SupabaseClient | null = null;

/** Server-only client. Never import this into a client component. */
export function db(): SupabaseClient {
  if (!sb) {
    const e = env();
    sb = createClient(e.SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return sb;
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(`[db] ${res.error.message}`);
  return res.data;
}

export type CommentStatus =
  | "new"
  | "pending_approval"
  | "auto_replied"
  | "replied"
  | "rejected"
  | "notify"
  | "ignored"
  | "error";

export interface CommentRow {
  id: string;
  brand_id: string;
  platform: "facebook" | "instagram";
  external_id: string;
  post_id: string;
  parent_id: string | null;
  author_id: string | null;
  author_name: string | null;
  text: string;
  post_text: string | null;
  commented_at: string;
  received_at: string;
  category: string | null;
  faq_id: string | null;
  status: CommentStatus;
  decision_reason: string | null;
}

export interface ReplyDraftRow {
  id: string;
  comment_id: string;
  text: string;
  final_text: string | null;
  model: string | null;
  confidence: number | null;
  status: "pending" | "sent" | "rejected" | "failed";
  created_at: string;
  error: string | null;
}

export async function getCommentByExternalId(
  platform: CommentRow["platform"],
  externalId: string,
): Promise<CommentRow | null> {
  const res = await db()
    .from("comments")
    .select("*")
    .eq("platform", platform)
    .eq("external_id", externalId)
    .maybeSingle();
  return check(res) as CommentRow | null;
}

/** Comments whose processing failed (for example a rate limit) since a time. */
export async function listErroredCommentsSince(brandId: string, sinceIso: string, limit = 20) {
  return check(
    await db()
      .from("comments")
      .select("*")
      .eq("brand_id", brandId)
      .eq("status", "error")
      .gte("received_at", sinceIso)
      .order("received_at", { ascending: true })
      .limit(limit),
  ) as CommentRow[];
}

/** Inserts a comment once. Returns null if it was already stored (webhook retry). */
export async function insertComment(brandId: string, c: IncomingComment): Promise<CommentRow | null> {
  const res = await db()
    .from("comments")
    .upsert(
      {
        brand_id: brandId,
        platform: c.platform,
        external_id: c.externalId,
        post_id: c.postId,
        parent_id: c.parentId,
        author_id: c.authorId,
        author_name: c.authorName,
        text: c.text,
        commented_at: c.createdAt,
      },
      { onConflict: "platform,external_id", ignoreDuplicates: true },
    )
    .select("*");
  const rows = check(res) as CommentRow[] | null;
  return rows && rows.length ? rows[0] : null;
}

export async function getComment(id: string): Promise<CommentRow> {
  return check(await db().from("comments").select("*").eq("id", id).single()) as CommentRow;
}

export async function updateComment(
  id: string,
  patch: Partial<{
    status: CommentStatus;
    category: string;
    faq_id: string | null;
    classification: Classification;
    decision_reason: string;
    post_text: string | null;
    error: string | null;
  }>,
) {
  check(await db().from("comments").update(patch).eq("id", id));
}

export async function insertReplyDraft(d: {
  comment_id: string;
  text: string;
  model: string;
  confidence: number;
  status?: ReplyDraftRow["status"];
}): Promise<ReplyDraftRow> {
  return check(await db().from("reply_drafts").insert(d).select("*").single()) as ReplyDraftRow;
}

export async function updateReplyDraft(
  id: string,
  patch: Partial<Pick<ReplyDraftRow, "status" | "final_text" | "error">> & {
    sent_reply_id?: string;
    decided_at?: string;
  },
) {
  check(await db().from("reply_drafts").update(patch).eq("id", id));
}

export async function getReplyDraft(id: string): Promise<ReplyDraftRow> {
  return check(await db().from("reply_drafts").select("*").eq("id", id).single()) as ReplyDraftRow;
}

export interface InboxItem {
  comment: CommentRow;
  draft: ReplyDraftRow | null;
}

/** Comments waiting on the owner: drafts to approve and comments flagged for him. */
export async function listInbox(brandId: string, limit = 50): Promise<InboxItem[]> {
  const comments = check(
    await db()
      .from("comments")
      .select("*")
      .eq("brand_id", brandId)
      .in("status", ["pending_approval", "notify", "error"])
      .order("received_at", { ascending: false })
      .limit(limit),
  ) as CommentRow[];
  if (!comments.length) return [];
  const drafts = check(
    await db()
      .from("reply_drafts")
      .select("*")
      .in(
        "comment_id",
        comments.map((c) => c.id),
      )
      .eq("status", "pending"),
  ) as ReplyDraftRow[];
  const byComment = new Map(drafts.map((d) => [d.comment_id, d]));
  return comments.map((c) => ({ comment: c, draft: byComment.get(c.id) ?? null }));
}

export async function countAutoRepliesSince(brandId: string, sinceIso: string): Promise<number> {
  const res = await db()
    .from("action_log")
    .select("id", { count: "exact", head: true })
    .eq("brand_id", brandId)
    .eq("kind", "auto_reply")
    .gte("created_at", sinceIso);
  if (res.error) throw new Error(`[db] ${res.error.message}`);
  return res.count ?? 0;
}

export async function logAction(brandId: string, kind: string, refId: string | null, detail: object) {
  check(await db().from("action_log").insert({ brand_id: brandId, kind, ref_id: refId, detail }));
}

export async function commentStatsSince(brandId: string, sinceIso: string) {
  const rows = check(
    await db()
      .from("comments")
      .select("category,status")
      .eq("brand_id", brandId)
      .gte("received_at", sinceIso),
  ) as { category: string | null; status: CommentStatus }[];
  const byCategory: Record<string, number> = {};
  let autoReplied = 0;
  let approved = 0;
  let pending = 0;
  for (const r of rows) {
    const k = r.category ?? "unclassified";
    byCategory[k] = (byCategory[k] ?? 0) + 1;
    if (r.status === "auto_replied") autoReplied++;
    if (r.status === "replied") approved++;
    if (r.status === "pending_approval") pending++;
  }
  return { total: rows.length, byCategory, autoReplied, approved, pending };
}

export async function saveCaptionDraft(brandId: string, request: object, result: object, model: string) {
  return check(
    await db().from("caption_drafts").insert({ brand_id: brandId, request, result, model }).select("*").single(),
  ) as { id: string };
}

export async function saveWeeklyPlan(brandId: string, plan: object, model: string) {
  return check(
    await db().from("weekly_plans").insert({ brand_id: brandId, plan, model }).select("*").single(),
  ) as { id: string };
}

export async function saveReport(r: {
  brand_id: string;
  period_start: string;
  period_end: string;
  data: object;
  report: object;
  model: string;
}) {
  return check(await db().from("reports").insert(r).select("*").single()) as { id: string };
}

export interface ReportRow {
  id: string;
  period_start: string;
  period_end: string;
  report: {
    headline: string;
    bestPost: { id: string; why: string } | null;
    worstPost: { id: string; why: string } | null;
    patterns: string[];
    nextWeek: string[];
  };
  data: { commentStats: Record<string, unknown>; postCount: number };
  created_at: string;
}

export async function listReports(brandId: string, limit = 12): Promise<ReportRow[]> {
  return check(
    await db()
      .from("reports")
      .select("*")
      .eq("brand_id", brandId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as ReportRow[];
}

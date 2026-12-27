import { brandOf } from "@/lib/brand";
import { rawOfMessages } from "@/lib/event-log";
import { latestApproval } from "@/modules/approvals/view";
import { advise, escalation, type Advice, type Urgent } from "@/modules/conversations/advice";
import type { Classification } from "@/modules/conversations/classification";
import { searchKnowledge } from "@/modules/knowledge/retrieve";
import { customerMemory } from "@/modules/memory/customer";
import { log } from "@/shared/log";
import type { ApprovalRow, ChannelRow, ConversationRow, DraftRow, MessageRow, WorkspaceRow } from "@/shared/types";

/** What the copilot shows beside a conversation. All of it is already known: no model, no platform call. */
export interface Panel {
  classification: Classification | null;
  escalation: Urgent | null;
  advice: Advice[];
  approval: Pick<ApprovalRow, "status" | "reason" | "risk" | "risk_reasons" | "expires_at" | "error" | "error_code"> | null;
  sources: { id: string; kind: string; title: string; text: string | null; used: boolean }[];
  customer: { conversations: number; firstSeen: string | null; categories: Record<string, number>; earlier: { at: string; category: string | null; last: string | null }[] } | null;
}

interface Input {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  messages: MessageRow[];
  draft: DraftRow | null;
  unknownSend: boolean;
  userId: string;
}

export async function copilotPanel({ ws, channel, conv, messages, draft, unknownSend, userId }: Input): Promise<Panel> {
  const msg = messages.filter((m) => m.direction === "in").at(-1) ?? null;
  const quietly = <T>(what: string, p: Promise<T>, otherwise: T) => p.catch((err) => (log.error(`[copilot] ${what} not read:`, err), otherwise));
  const [found, customer, approval] = await Promise.all([
    msg ? quietly("knowledge", searchKnowledge(ws.id, brandOf(ws), msg.text.slice(0, 500), { about: conv.post_text, limit: 4 }), []) : [],
    msg ? quietly("customer", customerMemory({ ws, channel, conv, msg }), null) : null,
    quietly("approval", latestApproval(ws, conv.id), null),
  ]);
  const classification = conv.classification as Classification | null;
  const used = draft?.sources ?? [];
  const base = { conv, classification, unknownSend };
  return {
    classification,
    escalation: escalation(base),
    advice: advise({ ...base, hasDraft: Boolean(draft), channelActive: channel.status === "active", userId }),
    approval: approval && { status: approval.status, reason: approval.reason, risk: approval.risk, risk_reasons: approval.risk_reasons, expires_at: approval.expires_at, error: approval.error, error_code: approval.error_code },
    sources: [
      ...used.map((s) => ({ id: s.id, kind: s.kind, title: s.title, text: found.find((f) => f.id === s.id)?.text.slice(0, 240) ?? null, used: true })),
      ...found.filter((f) => !used.some((s) => s.id === f.id)).map((f) => ({ id: f.id, kind: f.kind, title: f.title, text: f.text.slice(0, 240), used: false })),
    ].slice(0, 6),
    customer: customer && {
      conversations: customer.conversations, firstSeen: customer.firstSeen, categories: customer.categories,
      earlier: customer.earlier.map((e) => ({ at: e.at, category: e.category, last: e.turns.filter((t) => !t.fromPage).at(-1)?.text.slice(0, 120) ?? null })),
    },
  };
}

export interface Attachment {
  type: "image" | "video" | "audio" | "file";
  url: string;
}

const META_FILES = /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com)$/;

/** Files people sent, as Meta delivered them. Only links to Meta's own file servers: anything else in a payload is not shown. */
export function attachmentsIn(raw: unknown): Attachment[] {
  const list = (raw as { message?: { attachments?: unknown } } | null)?.message?.attachments;
  if (!Array.isArray(list)) return [];
  return list.slice(0, 10).flatMap((a: { type?: unknown; payload?: { url?: unknown } } | null) => {
    if (typeof a?.payload?.url !== "string") return [];
    try {
      const url = new URL(a.payload.url);
      if (url.protocol !== "https:" || !META_FILES.test(url.hostname)) return [];
      return [{ type: (["image", "video", "audio"] as const).find((t) => t === a.type) ?? "file", url: url.href }];
    } catch {
      return [];
    }
  });
}

/** By message id. Meta's links stop working after a while, and so does our record of them. */
export async function attachmentsOf(ws: WorkspaceRow, conv: ConversationRow, messages: MessageRow[]): Promise<Record<string, Attachment[]>> {
  if (conv.kind !== "message") return {};
  const ids = messages.filter((m) => m.direction === "in").map((m) => m.id).slice(-60);
  const raw = await rawOfMessages(ws.id, ids).catch((err) => (log.error("[copilot] attachments not read:", err), new Map<string, unknown>()));
  return Object.fromEntries([...raw].map(([id, r]) => [id, attachmentsIn(r)] as const).filter(([, a]) => a.length));
}

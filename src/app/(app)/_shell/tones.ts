import type { RowState } from "@/modules/inbox/list";
import type { Tone } from "@/ui/Tag";

/** The same thing has the same colour on every screen. */
export const categoryTone = (c: string | null | undefined): Tone => (({ praise: "praise", faq: "brand", question: "brand", complaint: "error", job_request: "warning", spam: "neutral" }) as Record<string, Tone>)[c ?? ""] ?? "neutral";

export const stateTone = (s: RowState): Tone =>
  s === "error" || s === "unknown_send" || s === "stuck" ? "error" : s === "maybe_spam" || s === "needs_reply" ? "warning" : s === "waiting_meta" || s === "queued" || s === "reading" ? "info" : s === "quick_reply" || s === "auto_reply" || s === "answered" || s === "answered_there" ? "success" : "neutral";

export const riskTone = (r: "low" | "medium" | "high"): Tone => ({ low: "success" as const, medium: "warning" as const, high: "error" as const })[r];

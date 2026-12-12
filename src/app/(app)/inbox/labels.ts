export const CATEGORY: Record<string, string> = {
  praise: "مدح",
  faq: "سؤال متكرر",
  question: "سؤال",
  complaint: "شكوى",
  job_request: "طلب شغل",
  spam: "سبام",
  other: "حاجة تانية",
};

export function initialOf(name: string | null): string {
  const letter = (name ?? "").replace(/[^\p{L}]/gu, "").charAt(0);
  return letter ? letter.toUpperCase() : "؟";
}

/** "3 د", "2 س", "أمس", or a date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "دلوقتي";
  if (s < 3600) return `${Math.floor(s / 60)} د`;
  if (s < 86400) return `${Math.floor(s / 3600)} س`;
  if (s < 172800) return "أمس";
  return new Date(iso).toLocaleDateString("ar-EG", { day: "numeric", month: "short" });
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
}

/** "{name}" in a bulk reply becomes each person's name, so the replies aren't all identical. */
export function personalize(text: string, name: string | null) {
  return text
    .replace(/\{name\}/g, name ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

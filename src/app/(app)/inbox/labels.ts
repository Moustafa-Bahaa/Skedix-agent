export { CATEGORY_LABEL as CATEGORY } from "@/modules/conversations/rules";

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
  return new Date(iso).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "short" });
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
}

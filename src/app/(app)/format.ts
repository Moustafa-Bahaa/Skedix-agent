/** Numbers and times as people read them here. */
export const num = (n: number) => n.toLocaleString("ar-EG-u-nu-latn");
/** "٨٥%", or a dash when there was nothing to count. */
export const percent = (x: number | null) => (x === null ? "—" : `${num(Math.round(x * 100))}%`);
export const seconds = (s: number | null) => (s === null ? "—" : s < 60 ? `${num(Math.round(s))} ث` : `${num(Math.round(s / 60))} د`);
export const dateTime = (iso: string) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
export const day = (iso: string) => new Date(iso).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Cairo" });

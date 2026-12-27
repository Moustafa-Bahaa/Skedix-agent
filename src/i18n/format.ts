import type { Locale } from ".";

/**
 * Numbers, money and times as people read them. Digits are 0-9 in both languages.
 * Days follow Cairo, where the product's days begin (see modules/analytics/overview.ts).
 */
const TAG: Record<Locale, string> = { ar: "ar-EG-u-nu-latn", en: "en-GB-u-nu-latn" };
const ZONE = "Africa/Cairo";

const WORDS = {
  ar: { now: "دلوقتي", min: "د", hour: "س", sec: "ث", yesterday: "أمس" },
  en: { now: "now", min: "m", hour: "h", sec: "s", yesterday: "yesterday" },
};

function build(l: Locale) {
  const tag = TAG[l];
  const w = WORDS[l];
  const date = (o: Intl.DateTimeFormatOptions) => {
    const f = new Intl.DateTimeFormat(tag, { timeZone: ZONE, ...o });
    return (iso: string) => f.format(new Date(iso));
  };
  const n = new Intl.NumberFormat(tag, { maximumFractionDigits: 2 });
  const short = date({ day: "numeric", month: "short" });
  const key = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });
  return {
    /** Between the things of a list. */
    list: l === "ar" ? "، " : ", ",
    num: (x: number) => n.format(x),
    /** "85%", or a dash when there was nothing to count. */
    percent: (x: number | null) => (x === null ? "—" : `${n.format(Math.round(x * 100))}%`),
    seconds: (s: number | null) => (s === null ? "—" : s < 60 ? `${n.format(Math.round(s))} ${w.sec}` : `${n.format(Math.round(s / 60))} ${w.min}`),
    /** Under ten seconds, with a tenth: whole seconds would say nothing. */
    quick: (s: number | null) => (s === null ? "—" : s < 60 ? `${n.format(s < 10 ? Math.round(s * 10) / 10 : Math.round(s))} ${w.sec}` : `${n.format(Math.round(s / 60))} ${w.min}`),
    money: (amount: number, currency: string) => {
      try {
        return new Intl.NumberFormat(tag, { style: "currency", currency, currencyDisplay: l === "ar" ? "symbol" : "code", maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
      } catch {
        return `${n.format(amount)} ${currency}`; // not a currency code
      }
    },
    dateTime: date({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }),
    day: date({ day: "numeric", month: "long", year: "numeric" }),
    shortDay: short,
    weekday: date({ weekday: "short" }),
    clock: date({ hour: "numeric", minute: "2-digit", hour12: true }),
    /** "3 د", "2 س", "أمس", or a date. */
    ago: (iso: string, now = Date.now()) => {
      const s = Math.max(0, (now - Date.parse(iso)) / 1000);
      if (s < 60) return w.now;
      if (s < 3600) return `${n.format(Math.floor(s / 60))} ${w.min}`;
      if (s < 86400) return `${n.format(Math.floor(s / 3600))} ${w.hour}`;
      return key.format(new Date(iso)) === key.format(new Date(now - 86400_000)) ? w.yesterday : short(iso);
    },
  };
}
export type Format = ReturnType<typeof build>;

const BUILT: Record<Locale, Format> = { ar: build("ar"), en: build("en") };
export const formatFor = (l: Locale) => BUILT[l];

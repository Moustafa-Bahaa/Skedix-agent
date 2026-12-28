/**
 * The two languages of the interface. Each screen has its words in text/, Arabic and English side by
 * side: TypeScript refuses one without the other, and only the words a screen uses are sent to it.
 * What the assistant writes to customers is not here; it speaks the brand's language.
 */
export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "ar";
export const LOCALE_COOKIE = "skx_lang";

export const isLocale = (x: unknown): x is Locale => LOCALES.includes(x as Locale);
export const dirOf = (l: Locale) => (l === "ar" ? "rtl" : "ltr");

export type Text<T> = Record<Locale, T>;
/** `en` must have everything `ar` has, and nothing else. */
export const text = <T,>(ar: T, en: NoInfer<T>): Text<T> => ({ ar, en });

type Forms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
const RULES = { ar: new Intl.PluralRules("ar"), en: new Intl.PluralRules("en") };
const DIGITS = { ar: new Intl.NumberFormat("ar-EG-u-nu-latn"), en: new Intl.NumberFormat("en-US") };

/** The right form for a number: Arabic has six ("محادثة", "محادثتين", "3 محادثات", "11 محادثة"). "#" is the number. */
export const plural = (l: Locale, n: number, forms: Forms) => (forms[RULES[l].select(n)] ?? forms.other).replace("#", DIGITS[l].format(n));

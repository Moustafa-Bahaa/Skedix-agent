/** Which language someone wrote in, and which one to answer in. Plain rules, so a wrong guess of the model's can be seen. Pure. */

export const LANGUAGES = ["ar-EG", "ar", "en", "mixed", "other"] as const;
export type Language = (typeof LANGUAGES)[number];

const EGYPTIAN = /(?<!\p{L})(?:عا[يو]ز(?:ه|ة|ين)?|[إا]زا[يى]|بكام|فين|منين|[إا]مت[يى]|د[يه]|مش|[إا]يه|كد[هة]|بتا(?:ع|عت|عة)\p{L}*|دلوقت[يى]|النهارد[هة]|بكر[هة]|لسه|[أا]و[يى]|عندكو|بت\p{L}{2,}وا|هت\p{L}{2,}|مفيش|محدش|علشان|عشان|ليه|اللي|[إا]?مبارح|بقال[يهن]\p{L}*|[إا]نتوا?|ينفع|طلع|تسلم|تحف[هة]|كويس|برضه|معلش|يا ?ريت|حد)(?!\p{L})/u;
/** Arabic in Latin letters: a digit stands for a letter ("3ayez", "a7la"). */
const FRANCO = /(?<![\p{L}\p{N}])(?=[a-z]*[23578][a-z])(?=\w*[a-z])[a-z23578]{3,}(?![\p{L}\p{N}])/iu;

export function detectLanguage(text: string): Language {
  const words = text.replace(/https?:\S+|\S+\.\S+\/\S*/g, " ").match(/[\p{L}\p{M}\p{N}'’]*\p{L}[\p{L}\p{M}\p{N}'’]*/gu) ?? [];
  const arabic = words.filter((w) => /\p{Script=Arabic}/u.test(w)).length;
  const latin = words.filter((w) => /^[\p{Script=Latin}'’]+$/u.test(w)).length; // "X20" is a name, in any language
  if (!arabic && FRANCO.test(text)) return "mixed";
  if (!arabic && !latin) return "other";
  if (arabic && latin / (arabic + latin) >= 0.2) return "mixed";
  if (arabic) return EGYPTIAN.test(text) ? "ar-EG" : "ar";
  return "en";
}

export interface ReplyLanguage {
  code: "ar-EG" | "ar" | "en" | "other";
  /** For the prompt. */
  name: string;
}

/**
 * The person's language decides between Arabic and English; which Arabic is the brand's choice, when it
 * made one. Nothing makes a brand speak Egyptian that didn't ask for it.
 */
export function replyLanguage(customer: Language, brandLanguage: string): ReplyLanguage {
  const brand = brandLanguage.trim();
  if (customer === "en") return { code: "en", name: "English" };
  const brandArabic = /arab|egypt|عرب|مصر|فصح|gulf|خليج|saudi|سعود/i.test(brand);
  if (customer === "other") return brandArabic || !brand ? { code: "ar", name: brand || "Arabic" } : { code: /english/i.test(brand) ? "en" : "other", name: brand };
  if (brandArabic) return { code: /egypt|مصر/i.test(brand) ? "ar-EG" : "ar", name: brand };
  return customer === "ar" ? { code: "ar", name: "Arabic" } : { code: "ar-EG", name: "Egyptian Arabic" };
}

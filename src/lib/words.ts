import { plainText } from "./links";

/**
 * How texts are compared, in one place. The words of knowledge_items.terms are made here
 * too: after changing `keywords`, items must be saved again to be found by the new form.
 */

/** Stretched letters back to one: "ليييينك" → "لينك", "linkkkk" → "link". Digits are left alone. */
export const stretchFree = (t: string) => t.replace(/(\p{L})\1{2,}/gu, "$1");

/** Letters made uniform, so "أسعار" and "اسعار" read the same. */
export const fold = (t: string) =>
  plainText(t)
    .toLowerCase()
    .replace(/[\u064b-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");

/** Words in order, folded, without "ال" and the letters that stick to it ("وال", "بال", "لل"). */
export const tokens = (t: string) => (fold(stretchFree(t)).match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.replace(/^(?:[وفبك]?ال|لل)(?=..)/, ""));

/** Words so common that sharing one means nothing. */
const COMMON = new Set(
  tokens("علي عشان ازاي هذا هذه ممكن عايز عاوز عايزه مش ايه انا انت احنا كان كده لما بس دي ده اللي الي عندي عندك محتاج لازم هل كيف ليه فين منين حاجه the and for you how what this that with can are have want from"),
);

/** The words of a text that say something. */
export const keywords = (t: string) => new Set(tokens(t).filter((w) => w.length > 2 && !COMMON.has(w)));

/** Whether a text contains one of the words or phrases, as whole words. */
export function mentions(text: string, phrases: string[]): boolean {
  const said = ` ${tokens(text).join(" ")} `;
  return phrases.some((p) => {
    const wanted = tokens(p).join(" ");
    return wanted !== "" && said.includes(` ${wanted} `);
  });
}

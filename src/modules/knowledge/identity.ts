import { plainText } from "@/lib/links";
import { fold, keywords, tokens } from "@/lib/words";

/**
 * The words that say WHICH product or service is meant, apart from the ones around it. Word lists, not
 * understanding: black is "أسود" here because the list says so, and a hoodie is a "هودي" only when the
 * owner wrote that name down as well. Pure.
 */

/** An amount of money, and a word on stock, in either language, on folded text. */
export const MONEY = /\d[\d.,]*\s*(?:egp|usd|sar|aed|kwd|eur|جنيه|دولار|ريال|درهم|دينار|\$|€|£)|(?:egp|usd|sar|aed|\$|€|£)\s*\d/;
export const STOCK = /متوفر|متاح|موجود|خلص|نفد|available|in stock|sold out|out of stock/;

/** One word for a colour or a size, in the two languages and the forms people use. The first one stands for all. */
const SAME = [
  "black اسود اسوده سودا سوداء", "white ابيض بيضا بيضاء", "red احمر حمرا حمراء", "blue ازرق زرقا زرقاء", "green اخضر خضرا خضراء", "yellow اصفر صفرا صفراء", "grey gray رمادي رصاصي", "brown بني",
  "beige بيج", "navy كحلي", "pink بينك بمبي وردي", "purple موف بنفسجي", "orange برتقالي", "gold دهبي ذهبي", "silver فضي",
  "small صغير صغيره سمول", "medium وسط متوسط ميديم ميديوم", "large كبير كبيره لارج",
].map((line) => line.split(" "));
const ONE = new Map(SAME.flatMap(([first, ...rest]) => rest.map((w) => [w, first])));
const COLOURS = new Set(SAME.slice(0, 15).map((x) => x[0]));
const SIZES = new Set(["xs", "small", "medium", "large", "xl", "xxl", "xxxl", "xxxxl", "xxxxxl"]);
const LETTER: Record<string, string> = { s: "small", m: "medium", l: "large" };

/** Said around a question about a price or stock, and never what it is about. */
export const AROUND = keywords(
  "سعر سعره سعرها السعر اسعار اسعاركم بكام بكم تمن تمنه تمنها ثمن كام جنيه لوسمحت سمحت فضلك طيب تمام اوك شكرا اهلا سلام عليكم اعرف اسال سؤال استفسار ابغي اريد نفسي عندكم عندكو متوفر متوفره متاح متاحه موجود موجوده حاليا دلوقتي لسه فاضل منه منها هو هي حابب محتاجه " +
  "price prices pricing cost costs much please does hello thanks tell know want need like there available stock still now right currently sell selling get buy these those your one ones",
);
/** What a thing is like, or what kind of thing it is. Two products share these all the time, so they never say which one is meant. */
export const ATTRIBUTES = new Set([
  ...keywords(
    "اسود اسوده سودا ابيض بيضا احمر حمرا ازرق زرقا اخضر خضرا اصفر صفرا رمادي بني بيج كحلي زهري روز موف برتقالي دهبي فضي غامق فاتح ساده قطن جلد صوف حرير جينز كتان خشب معدن " +
    "صغير صغيره كبير كبيره وسط متوسط مقاس مقاسات لون الوان جديد جديده قديم اصلي رجالي حريمي اطفال شبابي طويل قصير خفيف تقيل عادي مميز رخيص غالي حلو منتج منتجات حاجه قطعه موديل نوع ماركه براند " +
    "black white red blue green yellow grey gray brown beige navy pink purple orange gold silver dark light plain cotton leather wool silk denim linen wooden metal " +
    "small large medium big size sizes color colour colors colours new old original men women mens womens kids long short classic basic premium cheap product products item items piece model type brand",
  ),
  ...SIZES,
]);
/** Asked beside a price, not part of a product's name. */
export const SERVICE = keywords("توصيل شحن دفع استبدال استرجاع بياخد بيوصل يوم ايام امتي مصاريف رسوم delivery deliver shipping ship payment exchange return take takes days when arrive fee fees");

/** The sizes made one word each: "دبل اكس لارج", "2XL" and "XXL" are the same. */
const sizesJoined = (t: string) =>
  fold(t)
    .replace(/(?:دبل|دوبل|double)\s+(?:اكس|extra|x)[\s-]*(?:لارج|large|l)(?!\p{L})/gu, " xxl ")
    .replace(/(?:اكس|extra)[\s-]+(?:لارج|large)(?!\p{L})/gu, " xl ")
    .replace(/(?:اكس|extra)[\s-]+(?:سمول|small)(?!\p{L})/gu, " xs ")
    .replace(/(?<![\p{L}\d])([2-5])\s?xl(?!\p{L})/gu, (_, n: string) => ` ${"x".repeat(Number(n))}l `);

/** "s", "m" and "l" are sizes in an owner's own list, after the word "size", or written as capitals. Anywhere else they are what is left of "it's". */
function sizesIn(t: string, own: boolean): string[] {
  const text = sizesJoined(t);
  const long = [...text.matchAll(/(?<![\p{L}\p{N}])(x{1,5}[sl])(?![\p{L}\p{N}])/gu)].map((m) => m[1]);
  const letters = own ? [...text.matchAll(/(?<![\p{L}\p{N}'’&])([sml])(?![\p{L}\p{N}'’&])/gu)] : [...text.matchAll(/(?:size|مقاس)\s+([sml])(?![\p{L}\p{N}])/gu), ...plainText(t).matchAll(/(?<![\p{L}\p{N}'’&])([SML])(?![\p{L}\p{N}'’&])/gu)];
  return [...long, ...letters.map((m) => LETTER[m[1].toLowerCase()])];
}

const single = (w: string) => (/^[a-z]{4,}s$/.test(w) && !w.endsWith("ss") ? w.slice(0, -1) : w);
export const canon = (w: string) => ONE.get(w) ?? single(w);

/** The words of a text that may say which thing is meant, numbers left out. `own`: written by the owner as a name. */
export const naming = (t: string, own = false) => new Set([...[...keywords(sizesJoined(t))].filter((w) => !AROUND.has(w) && !/^\d+$/.test(w)).map(canon), ...sizesIn(t, own)]);
/** The name of something on file: its numbers are part of it, so "iPhone 15" isn't "iPhone 16". */
export const nameOf = (t: string) => new Set([...naming(t, true), ...tokens(t).filter((w) => /^\d+$/.test(w))]);
/** The numbers in a question, each with the word it stands after. */
export const numbersIn = (t: string) => tokens(t).flatMap((w, i, all) => (/^\d+$/.test(w) ? [{ n: w, after: i ? canon(all[i - 1]) : null }] : []));

const generic = (w: string) => ATTRIBUTES.has(w) || ATTRIBUTES.has(`${w}s`);
/** Whether some of the words name a thing, and don't only describe one. */
export const names = (words: Iterable<string>) => [...words].some((w) => !generic(w));
export const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));
export const same = (a: Set<string>, b: Set<string>) => a.size === b.size && within(a, b);
/** Two names that are written differently and say the same: "الهودي الأسود" and "هودي اسود". */
export const keyOf = (words: Set<string>) => [...words].sort().join(" ");
/** Shares a word that isn't just a colour, a size or "product". */
export const sharesName = (said: Set<string>, words: Set<string>) => [...said].some((w) => !generic(w) && words.has(w));

/** The colour or size words among these: where a product comes in several, they pick one. */
export const picking = (words: Iterable<string>) => [...words].filter((w) => COLOURS.has(w) || SIZES.has(w));
export const isColour = (w: string) => COLOURS.has(w);

/** References such as "BH-01", written any way: "bh01". */
export const codeOf = (sku: string) => fold(sku).replace(/[^\p{L}\p{N}]+/gu, "");
export const codesIn = (t: string) => new Set((fold(t).match(/[a-z0-9]+(?:[-_./][a-z0-9]+)*/g) ?? []).filter((w) => /\d/.test(w)).map(codeOf).filter((w) => w.length > 2 && /[a-z]/.test(w)));

import type { Intent } from "@/modules/conversations/intents";
import { fold } from "./words";

/** What a message seems to be about, read from its words alone. Word lists, not understanding: for where no model may be asked. */

/** In the order they decide the main intent. Matched on folded text: ا for أ, ه for ة, ي for ى. */
export const INTENT_SIGNS: [Intent, RegExp][] = [
  ["spam", /https?:|www\.|bit\.ly|اربح|اكسب \d|كسب \d|ربح يومي|زود متابعينك|متابعين حقيقيين|earn \$?\d|free followers|click (?:here|the link)|crypto signals/],
  ["abuse", /نصاب|حرامي|يا (?:حيوان|غبي|زباله)|اغبيا|\bidiots?\b|\bstupid\b|\bscammers?\b|\bthieves\b/],
  ["refund", /(?:رجع|ارجع|ترجع|استرد|استرجع|استرداد|استرجاع)\S*\s+(?:\S+\s+){0,2}(?:فلوس|المبلغ)|فلوسي|\brefund|money back/],
  ["order_tracking", /طلبي|الاوردر|اوردري|شحنتي|رقم الشحنه|فين الطلب|\bmy (?:order|package|parcel)\b|track/],
  ["complaint", /متاخر|اتاخر|مشكله|وحش|سيئ|زعلان|مكسور|خربان|بارد|ناقص|تعبان|تعب |مستشفي|تسمم|محدش (?:بيرد|رد)|\blate\b|broken|terrible|worst|never arrived|still waiting|wrong item|disappointed|\bhospital\b|\bsick\b|poison/],
  ["exchange", /ابدل|استبدال|تبديل|يتبدل|\bexchange\b|\bswap\b/],
  ["return", /ارجع|استرجاع|مرتجع|\breturn/],
  ["partnership", /تعاون|شراكه|نتعاون|\bcollab|partnership|sponsor/],
  ["job_inquiry", /وظيفه|وظايف|شغل عندكم|اشتغل معاكم|\bcv\b|\bhiring\b|vacanc|job opening/],
  ["pricing", /بكام|بكم|سعر|اسعار|تمن|كام جنيه|\bprices?\b|how much|\bcosts?\b/],
  ["discount", /خصم|عروض|كوبون|كود خصم|\bdiscount|\boffers?\b|coupon|promo/],
  ["availability", /متوفر|متاح|موجود|فاضل|عندكم مقاس|عندكم منه|\bavailable\b|in stock|do you (?:still )?have/],
  ["shipping", /توصيل|بتوصلوا|بيوصل|الشحن|شحن|\bdeliver|shipping|ship to/],
  ["payment", /فيزا|كاش|تقسيط|الدفع|ادفع|انستاباي|instapay|\bpay\b|payment|installment/],
  ["purchase", /عايز اطلب|عاوز اطلب|عايز احجز|احجز|عايز اشتري|i(?:'d| would) like to (?:order|buy|book)|i want to (?:order|buy|book)|can i book/],
  ["support", /بيطلعلي|\berror\b|ايرور|مش (?:بيفتح|راضي|شغال)|ازاي (?:اعمل|اشغل|استخدم|احل)|how do i|doesn't work|not working/],
  ["product_info", /خامه|خامته|قطن|مكونات|مواصفات|تفاصيل|material|ingredients|\bspecs\b|details|made of/],
  ["negative_feedback", /مش عاجبني|اقل من المتوقع|not (?:happy|impressed)|didn't like/],
  ["general_question", /[?؟]|مواعيد|بتفتحوا|فين|امتي|\bopen\b|\bwhere\b|\bwhen\b|هل /],
  ["praise", /جميل|حلو|تحفه|شكرا|تسلم|رائع|ممتاز|بحبكم|\blove\b|\bgreat\b|\bthank|amazing|\bbest\b|excellent/],
];
/** They weigh in only next to a question of substance: "حلو جدا، بكام؟" is about the price. */
export const LIGHT_INTENTS: Intent[] = ["general_question", "praise"];

/** What the words of a question ask for, the main thing first. Empty when none of the lists knows it. */
export function intentsBySigns(text: string): Intent[] {
  const said = fold(text);
  const hits = INTENT_SIGNS.filter(([, sign]) => sign.test(said)).map(([i]) => i);
  const heavy = hits.filter((i) => !LIGHT_INTENTS.includes(i) && !(i === "return" && hits.includes("refund")));
  return heavy.length ? heavy : hits.slice(0, 1);
}

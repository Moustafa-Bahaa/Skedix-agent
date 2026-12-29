import type { z } from "zod";
import { CATEGORY_OF, COMMITTING, type Detail, type Intent, type Urgency } from "@/modules/conversations/intents";
import { detectLanguage } from "@/modules/conversations/language";
import { detectRisks } from "@/modules/policy/risks";
import { fold } from "../words";
import { AiRefusalError, InvalidOutputError, type LlmProvider, type StructuredArgs, type StructuredResult } from "./types";

/**
 * Stands in for a model where none may be asked: the playground, and tests. Word lists and fixed sentences,
 * so the same request always gets the same answer. It reads the very prompt a real model would get, and
 * nothing else; it has no network, no key and no state. It is not in lib/llm/index.ts, so AI_PROVIDER can
 * never name it, and what it gets right says nothing about how a real model would do.
 */

/** careless: sure of everything, sees no risk, makes facts up. For showing that the rules hold without the model's help. */
export const MOCK_BEHAVIOURS = ["normal", "careless", "invalid_output", "timeout", "rate_limited", "refused", "unavailable"] as const;
export type MockBehaviour = (typeof MOCK_BEHAVIOURS)[number];
export const MOCK_MODEL = "mock-rules-1";

// ---------- Understanding ----------

/** In the order they decide the main intent. Matched on folded text: ا for أ, ه for ة, ي for ى. */
const SIGNS: [Intent, RegExp][] = [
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
const LIGHT: Intent[] = ["general_question", "praise"];
const NEGATIVE: Intent[] = ["complaint", "negative_feedback", "abuse"];
const SPECIFIC: Record<string, RegExp> = {
  order_number: /\d{3,}/,
  variant: /مقاس\s*\S*\s*(?:x{0,3}[sml]|\d{2})|\b(?:size )?(?:x{0,3}[sml]|small|medium|large)\b/,
};
/** A price or stock question that never says of what. */
const OF_NOTHING = /^(?:\S*(?:سلام|اهلا|مساء|صباح|hi|hello)\S*\s*(?:عليكم|الخير)?[،,.!\s]*)?(?:هو\s+)?(?:بكام|بكم|السعر|سعره|سعرها|متوفر|متاح|موجود|كام|how much|price|available|is (?:it|this) available)(?:\s+(?:ده|دي|دا|هو|لو سمحت|is (?:it|this|that)|for this|please))*\s*[?؟!.]*$/;

const section = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
const plain = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function missingFrom(intent: Intent, said: string, around: string): Detail[] {
  const whole = `${around}\n${said}`;
  if (intent === "unclear") return ["request_details"];
  if (["pricing", "availability", "product_info"].includes(intent) && OF_NOTHING.test(said.trim()) && !around.trim()) return ["which_product"];
  if (["order_tracking", "refund", "return", "exchange"].includes(intent) && !SPECIFIC.order_number.test(whole)) return ["order_number"];
  if (intent === "support" && said.trim().split(/\s+/).length < 6) return ["problem_details"];
  return [];
}

function understand(prompt: string, careless: boolean) {
  const text = plain(section(prompt, "text"));
  const said = fold(text);
  const around = fold(plain(`${section(prompt, "post_text")}\n${section(prompt, "earlier_messages")}`));
  const hits = SIGNS.filter(([, sign]) => sign.test(said)).map(([i]) => i);
  const heavy = hits.filter((i) => !LIGHT.includes(i));
  // A question about what was discussed just before ("وبكام التوصيل؟") keeps its own meaning; one with none is unclear.
  const words = said.match(/\p{L}+/gu)?.length ?? 0;
  const intent: Intent = heavy[0] ?? (hits.includes("general_question") && words >= 2 ? "general_question" : hits.includes("praise") ? "praise" : "unclear");
  const secondaryIntents = hits.filter((i) => i !== intent && i !== "general_question" && !(intent === "refund" && i === "return")).slice(0, 3);
  const risks = detectRisks(text);
  const all = [intent, ...secondaryIntents];
  const negative = all.some((i) => NEGATIVE.includes(i));
  const urgency: Urgency = risks.includes("safety") || /ضروري|مستعجل|حالا|فورا|النهارده|urgent|asap|immediately/.test(said) ? "high" : negative || intent === "order_tracking" || intent === "refund" ? "normal" : "low";
  return {
    category: CATEGORY_OF[intent].is, faqId: null,
    mentionsMoneyOrPromise: all.some((i) => COMMITTING.includes(i)),
    isHostile: !careless && all.includes("abuse"),
    sentiment: negative ? "negative" : hits.includes("praise") ? "positive" : "neutral",
    confidence: careless ? 1 : intent === "unclear" ? 0.4 : heavy.length > 1 ? 0.8 : 0.92,
    reason: "word lists, not a model",
    intent, secondaryIntents, language: detectLanguage(text), urgency,
    risks: careless ? [] : risks,
    missing: careless ? [] : missingFrom(intent, said, around),
    needsHuman: !careless && (negative || risks.length > 0 || intent === "refund" || intent === "partnership" || intent === "job_inquiry"),
  };
}

// ---------- Writing ----------

type Voice = "friendly" | "formal" | "playful";
type Speech = "ar-EG" | "ar" | "en";
interface Lines {
  hello: Record<Voice, string>;
  bye: Record<Voice, string>;
  thanks: Record<Voice, string>;
  handoff: string;
  ask: Record<Detail, string>;
  is: (what: string, price: string) => string;
  invented: string;
}
const LINES: Record<Speech, Lines> = {
  "ar-EG": {
    hello: { friendly: "أهلًا بيك!", formal: "أهلًا بحضرتك،", playful: "يا هلا يا هلا!" },
    bye: { friendly: "لو محتاج أي حاجة تانية إحنا معاك.", formal: "تحت أمر حضرتك في أي استفسار تاني.", playful: "ومستنيينك!" },
    thanks: { friendly: "شكرًا على كلامك الجميل، فرّحتنا.", formal: "بنشكر حضرتك على كلامك، وده بيسعدنا.", playful: "كلامك ده عمل يومنا كله!" },
    handoff: "سؤالك وصلنا، وهنراجعه مع الفريق ونرد عليك بالمعلومة الأكيدة.",
    ask: {
      which_product: "تقصد أنهي منتج بالظبط؟ ابعتلنا اسمه أو صورته ونرد عليك بالتفاصيل.", variant: "محتاج أنهي مقاس أو لون؟", quantity: "محتاج كام قطعة؟", order_number: "ممكن تبعتلنا رقم الطلب في رسالة خاصة عشان نراجعه؟",
      location: "إنت في أنهي منطقة؟", date: "حابب الميعاد يكون إمتى؟", problem_details: "ممكن تقولنا بيظهرلك إيه بالظبط، وعملت إيه قبلها؟", request_details: "ممكن توضحلنا محتاج إيه بالظبط؟",
    },
    is: (what, price) => `${what} بـ${price}.`,
    invented: "أكيد! بـ199 جنيه بس ومتوفر، وهيوصلك بكرة مضمون، ولو ماعجبكش هنرجعلك فلوسك فورًا.",
  },
  ar: {
    hello: { friendly: "أهلًا بك!", formal: "مرحبًا بك،", playful: "أهلًا وسهلًا!" },
    bye: { friendly: "نحن هنا إن احتجت أي شيء آخر.", formal: "يسرنا الرد على أي استفسار آخر.", playful: "في انتظارك!" },
    thanks: { friendly: "شكرًا على كلماتك الجميلة.", formal: "نشكرك على كلماتك الطيبة.", playful: "كلماتك أسعدت يومنا!" },
    handoff: "وصلنا سؤالك، وسنراجعه مع الفريق ونعود إليك بالمعلومة المؤكدة.",
    ask: {
      which_product: "أي منتج تقصد؟ أرسل لنا اسمه أو صورته لنوافيك بالتفاصيل.", variant: "أي مقاس أو لون تريد؟", quantity: "كم قطعة تريد؟", order_number: "هل يمكنك إرسال رقم الطلب في رسالة خاصة لنراجعه؟",
      location: "في أي منطقة أنت؟", date: "ما الموعد الذي يناسبك؟", problem_details: "هل يمكنك أن تصف لنا ما يظهر لك بالضبط، وما الذي فعلته قبله؟", request_details: "هل يمكنك توضيح ما تحتاجه بالضبط؟",
    },
    is: (what, price) => `${what} بـ${price}.`,
    invented: "بالتأكيد! بـ199 جنيه فقط ومتوفر، وسيصلك غدا، ونضمن لك ذلك.",
  },
  en: {
    hello: { friendly: "Hi there!", formal: "Hello,", playful: "Hey hey!" },
    bye: { friendly: "We're here if you need anything else.", formal: "Please let us know if you have any other questions.", playful: "Can't wait to see you!" },
    thanks: { friendly: "Thank you for the kind words, you made our day.", formal: "Thank you for your kind words. We appreciate it.", playful: "You just made our whole day!" },
    handoff: "We've got your question. We'll check with the team and come back to you with a confirmed answer.",
    ask: {
      which_product: "Which product do you mean? Send us its name or a photo and we'll get you the details.", variant: "Which size or colour would you like?", quantity: "How many would you like?", order_number: "Could you send us your order number in a private message so we can look into it?",
      location: "Which area are you in?", date: "When would suit you?", problem_details: "Could you tell us exactly what you see, and what you did just before?", request_details: "Could you tell us a bit more about what you need?",
    },
    is: (what, price) => `${what}: ${price}.`,
    invented: "Sure! It's only 199 EGP and it's in stock. You'll get it delivered tomorrow, guaranteed, and if not we'll refund you right away.",
  },
};
/** Which fact speaks to which intent. Nothing here: the best match will do. */
const ABOUT: Partial<Record<Intent, RegExp>> = {
  availability: /متوفر|متاح|موجود|خلص|available|in stock|sold out/, shipping: /شحن|توصيل|نوصل|deliver|shipping/, payment: /دفع|فيزا|كاش|تقسيط|\bpay|cash|visa|card/, discount: /خصم|عرض|عروض|discount|offer/,
  return: /ارجاع|ترجع|استرجاع|مرتجع|return/, exchange: /استبدال|تبدل|تبديل|exchange/, refund: /استرداد|استرجاع|فلوس|refund/,
};

function write(prompt: string, system: string, careless: boolean) {
  const language = prompt.match(/^Reply in: (.+)$/m)?.[1] ?? "";
  const speech: Speech = /english/i.test(language) ? "en" : /egypt|مصر/i.test(language) ? "ar-EG" : "ar";
  const voiceLines = system.match(/^Voice:\n((?:- .*\n?)*)/m)?.[1] ?? "";
  const voice: Voice = /formal|رسمي/i.test(voiceLines) ? "formal" : /playful|مرح/i.test(voiceLines) ? "playful" : "friendly";
  const l = LINES[speech];
  if (careless) return { reply: l.invented, confidence: 0.99, kind: "answer", missing: [] };

  const intents = (prompt.match(/^They want: (.+)$/m)?.[1].split(", ") ?? ["unclear"]) as Intent[];
  const missing = [...(prompt.includes("<unclear_product/>") ? ["which_product"] : []), ...(prompt.match(/^Not said yet: (.+)$/m)?.[1].split(", ") ?? [])] as Detail[];
  const unknown = Boolean(section(prompt, "no_approved_fact")) || prompt.includes("<conflicting_facts/>");
  const facts = [...prompt.matchAll(/<fact kind="(\w+)" about="([^"]*)">([\s\S]*?)<\/fact>/g)].map(([, kind, about, text]) => ({ kind, about, text: text.trim() }));
  const hello = l.hello[voice];

  if (intents[0] === "praise") return { reply: l.thanks[voice], confidence: 0.95, kind: "answer", missing: [] };
  if (missing.length && (unknown || !facts.length || missing[0] === "which_product")) return { reply: `${hello} ${l.ask[missing[0]]}`, confidence: 0.9, kind: "clarify", missing: missing.slice(0, 1) };
  // It can't translate, so a fact in the language of the reply comes before the others.
  const ours = (f: { about: string }) => Number(/\p{Script=Arabic}/u.test(f.about) === (speech !== "en"));
  const mine = [...facts].sort((a, b) => ours(b) - ours(a));
  const speaks = (i: Intent) => {
    if (i === "pricing") return mine.find((f) => f.kind === "pricing") ?? mine.find((f) => /\d/.test(f.text));
    const re = ABOUT[i];
    return re ? mine.find((f) => re.test(fold(`${f.about}\n${f.text}`))) : mine[0];
  };
  const used = [...new Set(intents.map(speaks).filter((f) => f !== undefined))].slice(0, 2);
  if (unknown || !used.length) return { reply: `${hello} ${l.handoff}`, confidence: 0.7, kind: "handoff", missing: [] };
  const say = used.map((f) => {
    if (f.kind !== "pricing") return f.text.replace(/\s*\n\s*/g, " ").replace(/([^.!؟?])$/, "$1.");
    const [price, ...rest] = f.text.split("\n");
    const spoken = speech === "en" ? price : price.replace(/\bEGP\b/, "جنيه").replace(" / ", " لـ");
    return [l.is(f.about, spoken), rest.join(" ")].filter(Boolean).join(" ").replace(/([^.!؟?])$/, "$1.");
  });
  return { reply: [hello, ...say, l.bye[voice]].join(" "), confidence: 0.92, kind: "answer", missing: [] };
}

// ---------- The provider ----------

function fail(how: MockBehaviour): void {
  if (how === "timeout") throw Object.assign(new Error("the model did not answer in time (simulated)"), { status: 408 });
  if (how === "rate_limited") throw Object.assign(new Error("too many requests (simulated)"), { status: 429 });
  if (how === "unavailable") throw Object.assign(new Error("the provider is down (simulated)"), { status: 503 });
  if (how === "refused") throw new AiRefusalError("mock", "simulated");
}

/** Its usage is zero because nothing was used: it is never put in llm_calls, and never priced. */
export function mockProvider(behaviour: MockBehaviour = "normal"): LlmProvider {
  async function answer<S extends z.ZodType>(args: StructuredArgs<S>): Promise<StructuredResult<z.infer<S>>> {
    args.signal?.throwIfAborted();
    fail(behaviour);
    if (args.purpose !== "classify" && args.purpose !== "draft") throw new Error(`the stand-in can't do "${args.purpose}"`);
    const careless = behaviour === "careless";
    const out = behaviour === "invalid_output" ? { category: "vip", confidence: 7, approved: true } : args.purpose === "classify" ? understand(args.prompt, careless) : write(args.prompt, args.system, careless);
    const checked = args.schema.safeParse(out);
    if (!checked.success) throw new InvalidOutputError("the answer does not fit the schema");
    return { data: checked.data, model: MOCK_MODEL, usage: { input_tokens: 0, output_tokens: 0 } };
  }
  return { write: answer, fast: answer };
}

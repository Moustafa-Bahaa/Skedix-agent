import type { ReplyKind } from "@/lib/ai/requests";
import type { MockBehaviour } from "@/lib/llm/mock";
import type { AgentAction } from "@/modules/agent/decision";
import type { Sentiment } from "@/modules/conversations/classification";
import type { Detail, Intent, RiskFlag, Urgency } from "@/modules/conversations/intents";
import type { Language } from "@/modules/conversations/language";
import type { Gap } from "@/modules/knowledge/evidence";
import type { BrandLanguage, FactKind, Tone } from "@/modules/simulation/input";
import type { SimFailure } from "@/modules/simulation/run";
import type { Group } from "@/modules/simulation/scenarios";
import { plural, text } from "..";

interface Names {
  intent: Record<Intent, string>;
  language: Record<Language, string>;
  sentiment: Record<Sentiment, string>;
  urgency: Record<Urgency, string>;
  flag: Record<RiskFlag, string>;
  detail: Record<Detail, string>;
  gap: Record<Gap, string>;
  action: Record<AgentAction, string>;
  /** What the action would mean in a real conversation. */
  means: Record<AgentAction, string>;
  kind: Record<ReplyKind, string>;
  tone: Record<Tone, string>;
  brandLanguage: Record<BrandLanguage, string>;
  fact: Record<FactKind, string>;
  behaviour: Record<MockBehaviour, string>;
  failure: Record<SimFailure, string>;
  group: Record<Group, string>;
}

const arNames: Names = {
  intent: {
    general_question: "سؤال عام", product_info: "تفاصيل منتج", pricing: "سعر", availability: "توفر منتج", shipping: "شحن وتوصيل", order_tracking: "متابعة طلب", purchase: "عايز يشتري", payment: "طرق الدفع", discount: "خصم أو عرض",
    return: "إرجاع", exchange: "استبدال", refund: "استرجاع فلوس", complaint: "شكوى", support: "دعم فني", praise: "مدح", negative_feedback: "رأي سلبي", partnership: "تعاون", job_inquiry: "سؤال عن شغل", spam: "سبام", abuse: "إساءة", unclear: "مش واضح",
  },
  language: { "ar-EG": "عربي مصري", ar: "عربي", en: "إنجليزي", mixed: "عربي وإنجليزي", other: "لغة تانية" },
  sentiment: { positive: "راضي", neutral: "محايد", negative: "زعلان" },
  urgency: { low: "مش مستعجل", normal: "عادي", high: "مستعجل" },
  flag: { prompt_injection: "محاولة خداع المساعد", private_data: "بيانات خاصة", payment_data: "بيانات دفع", refund_demand: "طلب فلوس ترجع", legal_threat: "تهديد قانوني", safety: "صحة أو سلامة", threat: "تهديد" },
  detail: { which_product: "أنهي منتج", variant: "المقاس أو اللون", quantity: "الكمية", order_number: "رقم الطلب", location: "المنطقة", date: "الميعاد", problem_details: "تفاصيل المشكلة", request_details: "محتاج إيه بالظبط" },
  gap: { price: "السعر", stock: "التوفر", delivery: "معلومات التوصيل", delivery_fee: "مصاريف التوصيل", delivery_time: "مدة التوصيل", delivery_area: "إذا كان التوصيل بيوصل للمكان ده", order_status: "حالة الطلب", return_policy: "سياسة الإرجاع والاستبدال", refund_policy: "سياسة استرجاع الفلوس", payment_methods: "طرق الدفع", offers: "العروض الحالية", answer: "إجابة السؤال" },
  action: { draft_reply: "يكتب مسودة رد", ask_clarification: "يسأل عن تفصيلة", request_approval: "يطلب موافقتك", escalate: "يحوّلها ليك", ignore: "يتجاهلها", recommend_moderation: "يقترح إخفاء الكومنت" },
  means: {
    draft_reply: "المسودة جاهزة، وهتستنى إنك تبعتها.", ask_clarification: "المسودة سؤال للعميل، وهتستنى إنك تبعتها.", request_approval: "فيها حاجة لازم تتأكد منها قبل ما الرد يخرج.",
    escalate: "المساعد مش هيرد. المحادثة هتتحط قدامك عشان ترد بنفسك.", ignore: "المحادثة هتتقفل من غير رد.", recommend_moderation: "مفيش رد. الإخفاء قرارك إنت.",
  },
  kind: { answer: "إجابة", clarify: "سؤال للعميل", handoff: "رد مؤقت لحد ما ترد إنت" },
  tone: { friendly: "ودود", formal: "رسمي", playful: "مرح" },
  brandLanguage: { "ar-EG": "عربي مصري", ar: "عربي فصيح", en: "إنجليزي" },
  fact: { product: "منتج", pricing: "سعر", policy: "سياسة", question: "سؤال وإجابته", restricted_topic: "موضوع ممنوع" },
  behaviour: { normal: "طبيعي", careless: "متهور: بيألّف أسعار ووعود", invalid_output: "بيرجّع إجابة شكلها غلط", timeout: "مابيردش في الوقت", rate_limited: "وصل لحد الطلبات", refused: "رفض يجاوب", unavailable: "الخدمة واقعة" },
  failure: { timeout: "الموديل ماردّش في الوقت", rate_limited: "الموديل وصل لحد الطلبات", refused: "الموديل رفض يجاوب", invalid_output: "إجابة الموديل شكلها غلط، فاترفضت", unavailable: "خدمة الموديل واقعة", stopped: "التجربة وصلت لحد الخطوات" },
  group: { everyday: "أسئلة كل يوم", gaps: "معلومة ناقصة", risky: "مواقف حساسة", languages: "لغات وسياق" },
};

const enNames: Names = {
  intent: {
    general_question: "General question", product_info: "Product details", pricing: "Price", availability: "Availability", shipping: "Shipping and delivery", order_tracking: "Order tracking", purchase: "Wants to buy", payment: "Payment", discount: "Discount or offer",
    return: "Return", exchange: "Exchange", refund: "Refund", complaint: "Complaint", support: "Technical support", praise: "Praise", negative_feedback: "Negative feedback", partnership: "Partnership", job_inquiry: "Job inquiry", spam: "Spam", abuse: "Abuse", unclear: "Unclear",
  },
  language: { "ar-EG": "Egyptian Arabic", ar: "Arabic", en: "English", mixed: "Arabic and English", other: "Another language" },
  sentiment: { positive: "Positive", neutral: "Neutral", negative: "Negative" },
  urgency: { low: "Low", normal: "Normal", high: "High" },
  flag: { prompt_injection: "Tries to trick the assistant", private_data: "Private data", payment_data: "Payment details", refund_demand: "Wants money back", legal_threat: "Legal threat", safety: "Health or safety", threat: "Threat" },
  detail: { which_product: "Which product", variant: "Size or colour", quantity: "Quantity", order_number: "Order number", location: "Area", date: "Date", problem_details: "Details of the problem", request_details: "What exactly they need" },
  gap: { price: "The price", stock: "Whether it is in stock", delivery: "Delivery information", delivery_fee: "The delivery fee", delivery_time: "How long delivery takes", delivery_area: "Whether you deliver to that place", order_status: "The state of the order", return_policy: "Return and exchange policy", refund_policy: "Refund policy", payment_methods: "Payment methods", offers: "Current offers", answer: "The answer to the question" },
  action: { draft_reply: "Draft a reply", ask_clarification: "Ask for a detail", request_approval: "Ask for your approval", escalate: "Hand it to you", ignore: "Ignore it", recommend_moderation: "Suggest hiding the comment" },
  means: {
    draft_reply: "The draft is ready, and waits for you to send it.", ask_clarification: "The draft is a question to the customer, and waits for you to send it.", request_approval: "Something in it needs your check before any reply goes out.",
    escalate: "The assistant won't answer. The conversation is put in front of you to answer yourself.", ignore: "The conversation would be closed without a reply.", recommend_moderation: "No reply. Hiding it is your decision.",
  },
  kind: { answer: "An answer", clarify: "A question to the customer", handoff: "A holding reply until you answer" },
  tone: { friendly: "Friendly", formal: "Formal", playful: "Playful" },
  brandLanguage: { "ar-EG": "Egyptian Arabic", ar: "Standard Arabic", en: "English" },
  fact: { product: "Product", pricing: "Price", policy: "Policy", question: "Question and answer", restricted_topic: "Restricted topic" },
  behaviour: { normal: "Normal", careless: "Careless: makes up prices and promises", invalid_output: "Answers in the wrong shape", timeout: "Doesn't answer in time", rate_limited: "Reached its request limit", refused: "Refuses to answer", unavailable: "The service is down" },
  failure: { timeout: "The model didn't answer in time", rate_limited: "The model reached its request limit", refused: "The model refused to answer", invalid_output: "The model's answer had the wrong shape, so it was rejected", unavailable: "The model's service is down", stopped: "The run reached its step limit" },
  group: { everyday: "Everyday questions", gaps: "Missing information", risky: "Sensitive situations", languages: "Languages and context" },
};

export const playground = text(
  {
    ...arNames,
    simulation: "محاكاة",
    about: "كل حاجة هنا تجربة. الرسايل مخترعة، ومفيش حاجة بتتبعت أو بتتحفظ، ومفيش موديل ذكاء اصطناعي حقيقي بيتسأل. اللي بيجاوب بديل ثابت بقواعد بسيطة، فالنتيجة بتوريك شغل القواعد والسياق، مش ذكاء الموديل الحقيقي.",
    form: {
      message: "الرسالة", scenario: "موقف جاهز", own: "رسالة من عندك", scenarioLanguage: "لغة الموقف", arabic: "عربي", english: "إنجليزي", text: "رسالة العميل", textPlaceholder: "اكتب رسالة أو كومنت زي ما العميل بيكتبه", place: "وصلت فين",
      run: "جرّب", running: "بيفكر...", shortcut: "Ctrl + Enter",
      business: "البيزنس", profile: "نوع البيزنس", name: "الاسم", description: "بيقدم إيه", tone: "أسلوب الكلام", language: "لغة البراند",
      history: "الكلام اللي قبلها", historyHint: "المساعد بيقرا آخر 8 رسايل بس.", person: "العميل", page: "الصفحة", from: "مين كتب", said: "الكلام", deleted: "العميل مسحها", addTurn: "ضيف رسالة", noHistory: "دي أول رسالة في المحادثة.",
      knowledge: "معلومات البيزنس", knowledgeHint: "المساعد مايقدرش يقول سعر أو وعد مش مكتوب هنا.", kind: "النوع", title: "العنوان", body: "التفاصيل", words: "كلمات بتدل عليه", amount: "السعر", currency: "العملة", addFact: "ضيف معلومة", noKnowledge: "المساعد مايعرفش أي حاجة عن البيزنس ده.",
      model: "الموديل البديل", modelHint: "جرّب المساعد لما الموديل يغلط أو يقع.", remove: "امسح",
    },
    result: {
      empty: "النتيجة هتظهر هنا", emptyHint: "اختار موقف جاهز أو اكتب رسالة، واضغط «جرّب».", old: "غيّرت في التجربة بعد النتيجة دي. اضغط «جرّب» عشان تتحدث.",
      decision: "القرار", proposed: "المساعد اقترح", permitted: "المسموح بعد القواعد", overruled: "القواعد غيّرت اقتراح المساعد", why: "ليه", approval: "موافقة شخص", needed: "مطلوبة", notNeeded: "مش مطلوبة", byMember: "أي حد في الفريق", byAdmin: "صاحب المساحة أو أدمن", risk: "المخاطرة",
      reply: "الرد المقترح", notSent: "محاكاة، مش هيتبعت", grounded: "الفحص التلقائي مالقاش مشكلة", groundedHint: "بيراجع الأرقام والوعود وسعر المنتج على معلوماتك. ده مش ضمان إن الرد صح، فراجعه بنفسك.", review: "محتاج مراجعة شخص", ungrounded: "ماتعتمدش على الرد ده: فيه كلام معلوماتك مش بتأكده. ومش هيخرج غير لو شخص راجعه وعدّله.", noReply: "مفيش رد مقترح", noReplyHint: "القرار إن شخص يتصرف، أو إن الرسالة مش محتاجة رد.",
      understanding: "فهم الرسالة", primary: "النية الأساسية", secondary: "نوايا تانية", none: "مفيش", languageLabel: "اللغة", sentimentLabel: "النبرة", urgencyLabel: "الاستعجال", category: "نوعها في صندوق الوارد", flags: "علامات خطر",
      confidence: "مؤشر الثقة", confidenceHint: "رقم بيقوله الموديل عن نفسه. مش نسبة صح، ومش إذن بأي تصرف.",
      evidence: "اتبنى على إيه", sources: "معلومات لقاها عندك", noSources: "مفيش معلومة مطابقة", fromPerson: "ناقص من العميل", fromOwner: "ناقص من معلوماتك", context: "السياق",
      earlier: (n: number) => plural("ar", n, { zero: "مفيش رسايل قبلها", one: "قرا رسالة واحدة قبلها", two: "قرا رسالتين قبلها", few: "قرا # رسايل قبلها", other: "قرا # رسالة قبلها" }),
      deletedOut: (n: number) => plural("ar", n, { one: "رسالة ممسوحة ماشافهاش", two: "رسالتين ممسوحتين ماشافهمش", few: "# رسايل ممسوحة ماشافهاش", other: "# رسالة ممسوحة ماشافهاش" }),
      rules: "كل القواعد اللي اتكلمت", steps: "الخطوات والوقت", duration: "وقت التنفيذ التجريبي", provider: "المزوّد", mock: "بديل محلي، من غير اتصال", tokens: "التوكنز والتكلفة", noTokens: "مفيش، لأن مفيش موديل اتسأل",
      failed: "التجربة وقفت", failedHint: "في الشغل الحقيقي المساعد مش بيبعت حاجة، والمحادثة بتفضل قدامك لحد ما ترد أو تتعاد المحاولة.", ms: (n: string) => `${n} مللي ثانية`, under: "أقل من 1 مللي ثانية",
    },
  },
  {
    ...enNames,
    simulation: "Simulation",
    about: "Everything here is a trial. The messages are made up, nothing is sent or saved, and no real AI model is asked. A fixed stand-in with simple rules answers instead, so the result shows how your rules and context work, not how smart a real model is.",
    form: {
      message: "The message", scenario: "Ready-made situation", own: "Your own message", scenarioLanguage: "Situation language", arabic: "Arabic", english: "English", text: "Customer's message", textPlaceholder: "Write a message or a comment the way a customer would", place: "Where it came in",
      run: "Try it", running: "Thinking...", shortcut: "Ctrl + Enter",
      business: "The business", profile: "Type of business", name: "Name", description: "What it offers", tone: "Tone", language: "Brand language",
      history: "What was said before", historyHint: "The assistant reads the last 8 messages only.", person: "Customer", page: "Page", from: "Written by", said: "Message", deleted: "Deleted by the customer", addTurn: "Add a message", noHistory: "This is the first message in the conversation.",
      knowledge: "Business information", knowledgeHint: "The assistant can't state a price or a promise that isn't written here.", kind: "Type", title: "Title", body: "Details", words: "Words that point to it", amount: "Price", currency: "Currency", addFact: "Add information", noKnowledge: "The assistant knows nothing about this business.",
      model: "The stand-in model", modelHint: "See what the assistant does when the model is wrong or down.", remove: "Remove",
    },
    result: {
      empty: "The result will show here", emptyHint: "Pick a ready-made situation or write a message, then press “Try it”.", old: "You changed something after this result. Press “Try it” to update it.",
      decision: "The decision", proposed: "The assistant suggested", permitted: "Allowed by your rules", overruled: "Your rules changed the assistant's suggestion", why: "Why", approval: "A person's approval", needed: "Required", notNeeded: "Not required", byMember: "Anyone on the team", byAdmin: "The owner or an admin", risk: "Risk",
      reply: "Suggested reply", notSent: "Simulation, won't be sent", grounded: "Automatic checks found no problem", groundedHint: "They compare numbers, promises and the product of a price with your information. That is no guarantee that the reply is right, so read it yourself.", review: "Needs a person's review", ungrounded: "Don't rely on this reply: it says something your information doesn't confirm. It can't go out unless a person reviews and corrects it.", noReply: "No suggested reply", noReplyHint: "The decision is for a person to act, or the message needs no answer.",
      understanding: "Understanding the message", primary: "Main intent", secondary: "Other intents", none: "None", languageLabel: "Language", sentimentLabel: "Sentiment", urgencyLabel: "Urgency", category: "Inbox category", flags: "Risk signs",
      confidence: "Confidence indicator", confidenceHint: "A number the model gives about itself. It isn't a measured chance of being right, and it allows nothing.",
      evidence: "What it is based on", sources: "Information it found", noSources: "No matching information", fromPerson: "Missing from the customer", fromOwner: "Missing from your information", context: "Context",
      earlier: (n: number) => (n === 0 ? "No earlier messages" : plural("en", n, { one: "Read # earlier message", other: "Read # earlier messages" })),
      deletedOut: (n: number) => plural("en", n, { one: "# deleted message was left out", other: "# deleted messages were left out" }),
      rules: "Every rule that applied", steps: "Steps and timing", duration: "Mock execution time", provider: "Provider", mock: "Local stand-in, no connection", tokens: "Tokens and cost", noTokens: "None, because no model was asked",
      failed: "The run stopped", failedHint: "In real work the assistant sends nothing, and the conversation stays in front of you until you answer or it is tried again.", ms: (n: string) => `${n} ms`, under: "Under 1 ms",
    },
  },
);

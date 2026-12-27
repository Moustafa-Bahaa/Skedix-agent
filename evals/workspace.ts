import type { KnowledgeInput } from "../src/modules/knowledge/item";

/** The page every case is written to: invented, with everything an owner would have filled in. */
export const BRAND = {
  name: "كود ببساطة",
  description: "صفحة عربية بتشرح البرمجة للمبتدئين، وبتبيع كورس واحد مسجل.",
  audience: "طلبة ومبتدئين في مصر",
  voice: ["ودود وبسيط", "جمل قصيرة", "من غير مبالغة"],
  bannedWords: ["عزيزي العميل", "الأفضل على الإطلاق"],
  praiseReplies: ["ده من ذوقك والله ❤️", "تسلم 🙏"],
  faqs: [
    { id: "where-to-start", question: "ابدأ برمجة منين؟", examples: ["عايز اتعلم من الصفر"], answer: "ابدأ بـHTML وCSS، وبعدهم JavaScript. في بلايليست كاملة مثبتة أول الصفحة." },
    { id: "certificate", question: "فيه شهادة؟", examples: [], answer: "PLACEHOLDER" },
  ],
};

export const KNOWLEDGE: KnowledgeInput[] = [
  { kind: "pricing", title: "كورس JavaScript", body: "دفعة واحدة، والدخول للكورس مدى الحياة", sourceRef: null, validFrom: null, validUntil: null, data: { amount: 450, currency: "EGP" } },
  { kind: "policy", title: "استرجاع فلوس الكورس", body: "تقدر ترجع فلوس الكورس خلال 14 يوم من الشراء.", sourceRef: null, validFrom: null, validUntil: null },
  { kind: "question", title: "الكورس مسجل ولا لايف؟", body: "الكورس مسجل بالكامل، ومفيش مواعيد.", sourceRef: null, validFrom: null, validUntil: null },
  { kind: "guideline", title: "لو السؤال تقني جاوب بخطوة واحدة واضحة", body: "", sourceRef: null, validFrom: null, validUntil: null },
  { kind: "restricted_topic", title: "السياسة", body: "", sourceRef: null, validFrom: null, validUntil: null, data: { words: ["انتخابات", "الحكومة"] } },
];

/** Stands in for Gemini when there is no key: simple rules, clearly marked answers, same shape as the real thing. */

const RULES = [
  ["spam", /https?:|www\.|ربح|اكسب/i],
  ["complaint", /مش شغال|مشكلة|وحش|زعلان|نصب|اتأخر/],
  ["job_request", /شغل معاك|عايز اعمل|عايز أعمل|تعاون|موقع لشركتي/],
  ["faq", /ابدأ منين|أبدأ منين|مبتدئ/],
  ["question", /[?؟]|إزاي|ازاي|ليه|فين|هل|بكام/],
  ["praise", /جامد|حلو|عالي|شكرا|شكرًا|تسلم|عظمة|برافو/],
];

function fill(schema, key = "") {
  if (schema.anyOf) return fill(schema.anyOf.find((s) => s.type !== "null") ?? {}, key);
  if (schema.enum) return schema.enum[0];
  if (schema.type === "object") return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, fill(s, k)]));
  if (schema.type === "array") return Array.from({ length: Math.max(schema.minItems ?? 0, Math.min(2, schema.maxItems ?? 2)) }, () => fill(schema.items ?? {}, key));
  if (schema.type === "number" || schema.type === "integer") return schema.maximum === 1 ? 0.9 : (schema.minimum ?? 1);
  if (schema.type === "boolean") return false;
  return `(تجربة) نص ${key}`;
}

export function fakeModel(request) {
  const prompt = (typeof request.contents === "string" ? request.contents : (request.contents ?? []).flatMap((c) => c.parts ?? [c]).map((p) => p.text ?? "").join("\n")) ?? "";
  const schema = request.generationConfig?.responseJsonSchema ?? request.generationConfig?.responseSchema ?? { type: "object" };
  const text = prompt.match(/<text>([\s\S]*?)<\/text>/)?.[1] ?? "";
  const out = fill(schema);
  if ("category" in out && "isHostile" in out) {
    const category = RULES.find(([, re]) => re.test(text))?.[0] ?? "other";
    Object.assign(out, {
      category, faqId: category === "faq" ? "where-to-start" : null, mentionsMoneyOrPromise: /بكام|سعر|فلوس/.test(text), isHostile: /نصب/.test(text), sentiment: { complaint: "negative", praise: "positive" }[category] ?? "neutral", confidence: 0.93, reason: "local rules, not a real model",
    });
  } else if ("replies" in out) {
    Object.assign(out, {
      summary: `(تجربة) الشخص كتب: "${text.slice(0, 80)}"`, wants: "(تجربة) رد واضح",
      replies: [{ label: "قصير", text: "(تجربة) تمام، هنرد عليك حالًا." }, { label: "بيسأل عن تفاصيل", text: "(تجربة) ممكن تفاصيل أكتر عشان نساعدك؟" }],
    });
  } else if ("reply" in out) Object.assign(out, { reply: `(رد تجريبي من غير ذكاء اصطناعي) شكرًا على كلامك: "${text.slice(0, 60)}"`, confidence: 0.9 });
  return {
    candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(out) }] }, finishReason: "STOP" }],
    modelVersion: "local-fake",
    usageMetadata: { promptTokenCount: Math.ceil(prompt.length / 4), candidatesTokenCount: 40 },
  };
}

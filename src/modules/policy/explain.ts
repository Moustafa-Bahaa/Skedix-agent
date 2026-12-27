import { CATEGORY_LABEL } from "@/modules/conversations/rules";

/**
 * The reasons our rules give, in the owner's language. They are stored in English (approvals,
 * conversations, runs), so this is the one place that turns them into words for people.
 */

const EXACT: Record<string, string> = {
  "the message was not classified": "المساعد معرفش يصنف الرسالة",
  "complaint, job request or hostile comment: owner handles it": "شكوى أو طلب شغل أو كلام حاد، وده محتاج رد منك إنت",
  "the restricted topics could not be checked": "مقدرناش نراجع المواضيع الممنوعة وقتها",
  "mentions money, deadlines or a promise": "فيها كلام عن فلوس أو مواعيد أو وعد",
  "asks about price, availability or guarantees": "بيسأل عن سعر أو توفر أو ضمان",
  "auto-reply is turned off": "المساعد شغال بوضع الاقتراح، فكل رد بيستنى موافقتك",
  "faq without a matching answer": "سؤال متكرر، بس ملوش إجابة مطابقة عندك",
  "faq answer is missing or not filled in": "سؤال متكرر، وإجابته لسه ماتكتبتش",
  "praise with a question in it": "مدح، بس جواه سؤال",
  "praise with a complaint's words in it": "اتصنفت مدح، بس فيها كلام شكوى",
  "low classification confidence": "المساعد مش متأكد من معنى الرسالة",
  "low reply confidence": "المساعد مش متأكد من الرد",
  "hourly auto-reply limit reached": "وصلنا لأقصى عدد ردود تلقائية في الساعة",
  "changes what others wrote: a person decides": "الإجراء ده بيخفي كلام حد تاني، فلازم شخص يقرر",
  "the workspace policy could not be read": "مقدرناش نقرا قواعد المساحة وقتها",
  "might be spam: owner decides": "ممكن يكون سبام، والقرار ليك",
  "no approved words to answer with": "مفيش كلام معتمد منك للرد التلقائي",
  "sent by a person from the inbox": "اتبعت بإيد حد من الفريق",
  "a draft waits for the owner": "فيه مسودة مستنية موافقتك",
  "a complaint": "شكوى",
  "a hostile message": "كلام حاد",
  "changes what others wrote": "بيخفي كلام حد تاني",
  "money, availability or a promise": "فلوس أو توفر أو وعد",
  "not sure what the message means": "المساعد مش متأكد من معنى الرسالة",
  "not sure about the answer": "المساعد مش متأكد من الرد",
  "a public answer in the model's own words": "رد علني من صياغة المساعد",
  "empty reply": "الرد فاضي",
  "contains a link": "الرد فيه لينك",
  "contains a phone number": "الرد فيه رقم تليفون",
  "replaced by a newer reply": "اتبدل بمسودة أحدث",
  "replaced by a newer request": "اتبدل بطلب أحدث",
  "the reply was changed before it was sent": "الكلام اتعدل قبل ما يتبعت",
  "the person wrote again since": "الشخص كتب تاني بعدها",
  "the channel is not connected": "الحساب مش مربوط",
  "the conversation or its channel is gone": "المحادثة أو الحساب مش موجودين",
  "the draft was replaced or dropped": "المسودة اتبدلت أو اتلغت",
  "the conversation was answered or closed": "المحادثة اترد عليها أو اتقفلت",
  "the conversation was answered or closed since": "المحادثة اترد عليها أو اتقفلت بعدها",
  "it may or may not have gone through": "مش مؤكد إذا كان الرد وصل ولا لأ",
  "cut off while it was carried out": "اتقطع وهو بيتنفذ",
  "a person confirmed it was not posted": "اتأكدنا إنه ماوصلش",
  "the owner answered or closed it meanwhile": "حد من الفريق رد أو قفلها في نفس الوقت",
  "spam (ai)": "سبام مؤكد",
};

const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^held: ([\s\S]+)$/, (m) => explain(m[1])],
  [/^restricted topic \(([\s\S]+)\): owner handles it$/, (m) => `موضوع من المواضيع الممنوعة: ${m[1]}`],
  [/^a restricted topic \(([\s\S]+)\)$/, (m) => `موضوع ممنوع: ${m[1]}`],
  [/^touches a restricted topic \(([\s\S]+)\)$/, (m) => `الرد بيلمس موضوع ممنوع: ${m[1]}`],
  [/^category "(\w+)" needs approval$/, (m) => `نوعها «${CATEGORY_LABEL[m[1]] ?? m[1]}»، وده بيستنى موافقتك`],
  [/^workspace rule: ([\s\S]+)$/, (m) => `قاعدة من عندك: ${m[1]}`],
  [/^contains banned word "([\s\S]+)"$/, (m) => `الرد فيه كلمة ممنوعة: ${m[1]}`],
  [/^contains a restricted link/, () => "الرد فيه لينك تواصل أو لينك مختصر"],
  [/^quick reply has a restricted link/, () => "الرد السريع فيه لينك تواصل أو لينك مختصر"],
  [/^says "([\s\S]+)", which is not in an approved answer$/, (m) => `الرد فيه «${m[1]}»، ومش موجودة في معلوماتك المعتمدة`],
  [/^(\w+) within auto-reply rules$/, (m) => `«${CATEGORY_LABEL[m[1]] ?? m[1]}» مسموح يترد عليها لوحده`],
  [/^agent: stopped, ([\s\S]+)$/, () => "المساعد وقف لأنه وصل للحد المسموح في المرة الواحدة"],
  [/^reached the limit of/, () => "وصل للحد المسموح في المرة الواحدة"],
];

/** Falls back to the text itself, so nothing is ever hidden. */
export function explain(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  if (!r) return "";
  if (EXACT[r]) return EXACT[r];
  for (const [re, say] of PATTERNS) {
    const m = r.match(re);
    if (m) return say(m);
  }
  return r;
}

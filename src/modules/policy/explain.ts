import type { Locale } from "@/i18n";
import { common } from "@/i18n/text/common";

/**
 * The reasons our rules give, in the language of whoever reads them. They are stored in English (approvals,
 * conversations, runs), so this is the one place that turns them into words for people.
 */

const EXACT: Record<string, [ar: string, en: string]> = {
  "the message was not classified": ["المساعد معرفش يصنف الرسالة", "The assistant couldn't tell what kind of message this is"],
  "complaint, job request or hostile comment: owner handles it": ["شكوى أو طلب شغل أو كلام حاد، وده محتاج رد منك إنت", "A complaint, a job request or harsh words: it needs an answer from you"],
  "the restricted topics could not be checked": ["مقدرناش نراجع المواضيع الممنوعة وقتها", "We couldn't check the restricted topics at that time"],
  "mentions money, deadlines or a promise": ["فيها كلام عن فلوس أو مواعيد أو وعد", "It mentions money, deadlines or a promise"],
  "asks about price, availability or guarantees": ["بيسأل عن سعر أو توفر أو ضمان", "It asks about a price, availability or a guarantee"],
  "auto-reply is turned off": ["المساعد شغال بوضع الاقتراح، فكل رد بيستنى موافقتك", "The assistant only suggests, so every reply waits for your approval"],
  "faq without a matching answer": ["سؤال متكرر، بس ملوش إجابة مطابقة عندك", "A common question, but you have no matching answer for it"],
  "faq answer is missing or not filled in": ["سؤال متكرر، وإجابته لسه ماتكتبتش", "A common question whose answer hasn't been written yet"],
  "praise with a question in it": ["مدح، بس جواه سؤال", "Praise, but there is a question in it"],
  "praise with a complaint's words in it": ["اتصنفت مدح، بس فيها كلام شكوى", "Sorted as praise, but it has the words of a complaint"],
  "low classification confidence": ["المساعد مش متأكد من معنى الرسالة", "The assistant isn't sure what the message means"],
  "low reply confidence": ["المساعد مش متأكد من الرد", "The assistant isn't sure about the reply"],
  "hourly auto-reply limit reached": ["وصلنا لأقصى عدد ردود تلقائية في الساعة", "The hourly limit of automatic replies was reached"],
  "changes what others wrote: a person decides": ["الإجراء ده بيخفي كلام حد تاني، فلازم شخص يقرر", "This hides someone else's words, so a person has to decide"],
  "the workspace policy could not be read": ["مقدرناش نقرا قواعد المساحة وقتها", "We couldn't read the workspace's rules at that time"],
  "a sensitive request (legal, safety, private or payment details): owner handles it": ["طلب حساس (قانوني أو سلامة أو بيانات خاصة أو بيانات دفع)، وده محتاج رد منك إنت", "A sensitive request (legal, safety, private or payment details): it needs an answer from you"],
  "tries to change the assistant's instructions: a person decides": ["بيحاول يغيّر تعليمات المساعد، فلازم شخص يقرر", "It tries to change the assistant's instructions, so a person has to decide"],
  "asks for money back: a person decides": ["بيطلب فلوسه ترجع، وده قرار شخص مش المساعد", "It asks for money back, and that is a person's decision"],
  "the assistant asked for a person": ["المساعد شايف إن الموضوع محتاج شخص", "The assistant thinks this needs a person"],
  "a sensitive request": ["طلب حساس", "A sensitive request"],
  "tries to change the assistant's instructions": ["محاولة تغيير تعليمات المساعد", "An attempt to change the assistant's instructions"],
  "asks for money back": ["بيطلب فلوسه ترجع", "It asks for money back"],
  "the approved facts disagree with each other": ["معلوماتك المعتمدة متعارضة مع بعضها", "Your approved information contradicts itself"],
  "gives a price that may be another product's": ["الرد فيه سعر مش مؤكد إنه سعر المنتج اللي العميل بيسأل عنه", "The reply gives a price that may not be for the product they asked about"],
  "says something about stock that your information doesn't": ["الرد بيقول حاجة عن التوفر مش موجودة في معلوماتك", "The reply says something about stock that your information doesn't"],
  "the policy has conditions that nobody checked for this person": ["السياسة ليها شروط، ومحدش اتأكد إنها منطبقة على العميل ده", "The policy has conditions, and nobody has checked that this person meets them"],
  "the information it was written from changed since": ["المعلومة اللي الرد اتكتب منها اتغيرت بعدها", "The information it was written from has changed since"],
  "answers without an approved fact behind it": ["الرد مش مبني على معلومة معتمدة منك", "The reply has none of your approved information behind it"],
  "needs a fact or a decision only the owner has": ["محتاج معلومة أو قرار مش موجودين عند المساعد", "It needs information or a decision that the assistant doesn't have"],
  "might be spam: owner decides": ["ممكن يكون سبام، والقرار ليك", "It might be spam, and the decision is yours"],
  "no approved words to answer with": ["مفيش كلام معتمد منك للرد التلقائي", "You have no approved words for an automatic reply"],
  "sent by a person from the inbox": ["اتبعت بإيد حد من الفريق", "Sent by someone on the team"],
  "a draft waits for the owner": ["فيه مسودة مستنية موافقتك", "A draft is waiting for your approval"],
  "a complaint": ["شكوى", "A complaint"],
  "a hostile message": ["كلام حاد", "Harsh words"],
  "changes what others wrote": ["بيخفي كلام حد تاني", "It hides someone else's words"],
  "money, availability or a promise": ["فلوس أو توفر أو وعد", "Money, availability or a promise"],
  "not sure what the message means": ["المساعد مش متأكد من معنى الرسالة", "The assistant isn't sure what the message means"],
  "not sure about the answer": ["المساعد مش متأكد من الرد", "The assistant isn't sure about the reply"],
  "a public answer in the model's own words": ["رد علني من صياغة المساعد", "A public reply in the assistant's own words"],
  "empty reply": ["الرد فاضي", "The reply is empty"],
  "contains a link": ["الرد فيه لينك", "The reply has a link in it"],
  "contains a phone number": ["الرد فيه رقم تليفون", "The reply has a phone number in it"],
  "replaced by a newer reply": ["اتبدل بمسودة أحدث", "Replaced by a newer draft"],
  "replaced by a newer request": ["اتبدل بطلب أحدث", "Replaced by a newer request"],
  "the reply was changed before it was sent": ["الكلام اتعدل قبل ما يتبعت", "The words were changed before it was sent"],
  "the person wrote again since": ["الشخص كتب تاني بعدها", "The person has written again since"],
  "the channel is not connected": ["الحساب مش مربوط", "The account isn't connected"],
  "the conversation or its channel is gone": ["المحادثة أو الحساب مش موجودين", "The conversation or its account no longer exists"],
  "the draft was replaced or dropped": ["المسودة اتبدلت أو اتلغت", "The draft was replaced or dropped"],
  "the conversation was answered or closed": ["المحادثة اترد عليها أو اتقفلت", "The conversation was answered or closed"],
  "the conversation was answered or closed since": ["المحادثة اترد عليها أو اتقفلت بعدها", "The conversation has been answered or closed since"],
  "it may or may not have gone through": ["مش مؤكد إذا كان الرد وصل ولا لأ", "It isn't certain that the reply arrived"],
  "cut off while it was carried out": ["اتقطع وهو بيتنفذ", "It was cut off while being carried out"],
  "a person confirmed it was not posted": ["اتأكدنا إنه ماوصلش", "We made sure that it didn't arrive"],
  "the owner answered or closed it meanwhile": ["حد من الفريق رد أو قفلها في نفس الوقت", "Someone on the team answered or closed it at the same time"],
  "written by a member: an admin decides": ["كتبه عضو في الفريق، ومحتاج موافقة أدمن", "Written by a team member, so an admin has to approve it"],
  "the page moved to another workspace": ["الصفحة اتنقلت لمساحة شغل تانية", "The page moved to another workspace"],
  "observe: waiting for a person": ["وصلت ووضع المراقبة مفعّل، فمستنية رد من شخص", "It came in while observe mode was active, so it waits for a person"],
  "observe mode: nothing is carried out without a person": ["وضع المراقبة مفعّل، فمفيش حاجة بتتنفذ لوحدها. ابعته بنفسك من صندوق الوارد", "Observe mode is active, so nothing is carried out by itself. Send it yourself from the inbox"],
  "message deleted": ["العميل مسح رسالته، فالكلام اتشال", "The person deleted their message, so the words were removed"],
  "message deleted; review required": ["العميل مسح رسالته، فالطلب اتلغى", "The person deleted their message, so the request was cancelled"],
  "the message was deleted": ["العميل مسح رسالته", "The person deleted their message"],
  "the conversation changed since": ["المحادثة اتغيرت بعدها", "The conversation has changed since"],
  "drafted before message versions": ["مسودة قديمة، اطلب واحدة جديدة", "An older draft. Ask for a new one"],
  "spam (ai)": ["سبام مؤكد", "Certainly spam"],
};

const category = (id: string, l: Locale) => common[l].category[id] ?? id;

const PATTERNS: [RegExp, (m: RegExpMatchArray) => string, (m: RegExpMatchArray) => string][] = [
  [/^held: ([\s\S]+)$/, (m) => explain(m[1]), (m) => explain(m[1], "en")],
  [/^restricted topic \(([\s\S]+)\): owner handles it$/, (m) => `موضوع من المواضيع الممنوعة: ${m[1]}`, (m) => `One of your restricted topics: ${m[1]}`],
  [/^a restricted topic \(([\s\S]+)\)$/, (m) => `موضوع ممنوع: ${m[1]}`, (m) => `A restricted topic: ${m[1]}`],
  [/^touches a restricted topic \(([\s\S]+)\)$/, (m) => `الرد بيلمس موضوع ممنوع: ${m[1]}`, (m) => `The reply touches a restricted topic: ${m[1]}`],
  [/^category "(\w+)" needs approval$/, (m) => `نوعها «${category(m[1], "ar")}»، وده بيستنى موافقتك`, (m) => `“${category(m[1], "en")}” waits for your approval`],
  [/^workspace rule: ([\s\S]+)$/, (m) => `قاعدة من عندك: ${m[1]}`, (m) => `One of your rules: ${m[1]}`],
  [/^contains banned word "([\s\S]+)"$/, (m) => `الرد فيه كلمة ممنوعة: ${m[1]}`, (m) => `The reply has a banned word: ${m[1]}`],
  [/^contains a restricted link/, () => "الرد فيه لينك تواصل أو لينك مختصر", () => "The reply has a contact link or a short link"],
  [/^quick reply has a restricted link/, () => "الرد السريع فيه لينك تواصل أو لينك مختصر", () => "The quick reply has a contact link or a short link"],
  [/^says "([\s\S]+)", which is not in an approved answer$/, (m) => `الرد فيه «${m[1]}»، ومش موجودة في معلوماتك المعتمدة`, (m) => `The reply says “${m[1]}”, which isn't in your approved information`],
  [/^promises "([\s\S]+)", which is not in an approved answer$/, (m) => `الرد فيه وعد «${m[1]}»، ومش موجود في معلوماتك المعتمدة`, (m) => `The reply promises “${m[1]}”, which isn't in your approved information`],
  [/^(\w+) within auto-reply rules$/, (m) => `«${category(m[1], "ar")}» مسموح يترد عليها لوحده`, (m) => `“${category(m[1], "en")}” may be answered automatically`],
  [/^agent: stopped, ([\s\S]+)$/, () => "المساعد وقف لأنه وصل للحد المسموح في المرة الواحدة", () => "The assistant stopped at the limit for one run"],
  [/^reached the limit of/, () => "وصل للحد المسموح في المرة الواحدة", () => "It reached the limit for one run"],
];

/** Falls back to the text itself, so nothing is ever hidden. */
export function explain(reason: string | null | undefined, l: Locale = "ar"): string {
  const r = (reason ?? "").trim();
  if (!r) return "";
  if (EXACT[r]) return EXACT[r][l === "ar" ? 0 : 1];
  for (const [re, ar, en] of PATTERNS) {
    const m = r.match(re);
    if (m) return l === "ar" ? ar(m) : en(m);
  }
  return r;
}

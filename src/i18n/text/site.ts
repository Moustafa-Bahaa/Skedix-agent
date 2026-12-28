import { text } from "..";

type Net = "ig" | "fb";
type Outcome = "auto" | "draft" | "owner" | "closed";
export interface DemoItem {
  who: string;
  net: Net;
  text: string;
  outcome: Outcome;
  reply?: string;
}

/** The public home page. Without a chosen language (search engines, a first visit) it is the Arabic one. */
const ar = {
  title: "Skedix Agent · كومنتات صفحتك بترد على نفسها",
  description: "Skedix بيجمع كومنتات فيسبوك وإنستجرام في مكان واحد، يرد على الأسئلة المتكررة بلهجة البراند بتاعك، ويسيبلك الشكاوى وطلبات الشغل.",
  links: "روابط",
  how: "بيشتغل إزاي",
  what: "بيعمل إيه",
  signIn: "ادخل",
  soon: "لسه بنجربه على صفحاتنا، والاشتراكات هتفتح قريب",
  headline: "كومنتات صفحتك بترد على نفسها، وإنت بتشوف اللي يستاهل بس.",
  lede: "Skedix بيجمع كومنتات فيسبوك وإنستجرام في مكان واحد، يقرا كل كومنت، ويرد على الأسئلة المتكررة بلهجة البراند بتاعك. والشكاوى وطلبات الشغل بيسيبهالك.",
  steps: [
  { t: "اربط صفحتك", d: "بتدخل بحساب فيسبوك وتختار الصفحة. حساب إنستجرام البيزنس المربوط بيها بيتربط معاها لوحده." },
  { t: "المساعد يقرا كل كومنت", d: "بيعرف ده سؤال ولا مدح ولا شكوى ولا طلب شغل، ويكتب رد بنفس طريقة كلامك." },
  { t: "إنت تقرر", d: "توافق على الرد بضغطة، أو تعدّله، أو تسيب المساعد يرد لوحده على المدح والأسئلة المتكررة بس." },
],
  whatTitle: "بيعمل عنك إيه",
  features: [
  { t: "صندوق وارد واحد", d: "كومنتات فيسبوك وإنستجرام في قايمة واحدة، متصنفة ومتفلترة، بدل ما تلف على كل بوست." },
  { t: "ردود بلهجتك", d: "بتكتبله البراند بيقدم إيه وبيتكلم إزاي، وهو بيكتب الردود على الأساس ده. وتقدر تعدّل المسودة قبل ما تبعتها." },
  { t: "الإجابات المتكررة جاهزة", d: "الأسعار، المواعيد، اللينك. بتكتب الإجابة مرة واحدة، وهو بيصيغها لكل واحد على حسب سؤاله." },
  { t: "تنبيه على تليجرام", d: "أول ما ييجي طلب شغل أو شكوى، بيوصلك تنبيه على تليجرام عشان متفوتش فرصة ولا عميل زعلان." },
  { t: "رد واحد لكومنتات كتير", d: "تختار 20 كومنت مرة واحدة وتبعتلهم رد، واسم كل واحد بيتحط في رده لوحده." },
  { t: "كومنتات المسابقات بتتقفل لوحدها", d: "«1» و«🔥» والكلمات اللي أوتوميشن تاني بيرد عليها مبتضيعش وقتك ولا بتظهر في اللي مستنيك." },
  { t: "تقرير كل سبت", d: "أحسن وأضعف بوست في الأسبوع والسبب، والناس كانت بتسأل عن إيه، وأفكار للبوستات الجاية." },
  { t: "كابشن وخطة أسبوع", d: "تكتب الموضوع، ياخد منك كابشن جاهز لفيسبوك وإنستجرام بنفس أسلوب صفحتك." },
],
  controlTitle: "إنت اللي ماسك الدفة",
  controlLede: "المساعد بيوفر وقتك، مش بيتكلم بالنيابة عنك من غير ما تعرف.",
  control: [
  "مفيش رد بيتبعت لوحده غير لما إنت تشغّل الرد التلقائي.",
  "حتى وهو شغال، بيرد لوحده على المدح والأسئلة المتكررة بس، ولما يكون متأكد من الرد.",
  "الشكاوى وطلبات الشغل دايمًا بتستناك إنت.",
  "فيه حد أقصى للردود التلقائية في الساعة، وكلمات ممنوعة عمره ما يكتبها.",
],
  finalTitle: "عايز تبقى من أول الناس اللي تجربه؟",
  finalLede: "سيب إيميلك، وأول ما الاشتراكات تفتح هنبعتلك. واتساب وتيك توك جايين بعد كده.",
  legal: "روابط قانونية",
  form: {
    email: "إيميلك",
    page: "لينك صفحتك، لو حابب",
    submit: "عايز أجربه أول ما ينزل",
    working: "بنسجل...",
    note: "مش هنبعتلك حاجة غير رسالة واحدة لما الاشتراكات تفتح.",
    done: "تمام، اسمك في القايمة. أول ما الاشتراكات تفتح هنبعتلك على الإيميل ده.",
    already: "الإيميل ده في القايمة من قبل كده. هنبعتلك أول ما نفتح.",
  },
  demo: {
    label: "مثال على صندوق الوارد",
    head: "صندوق الوارد",
    example: "مثال توضيحي",
    reading: "بيقرا الكومنت...",
    outcome: { auto: "المساعد رد لوحده", draft: "الرد جاهز، مستني موافقتك", owner: "محتاجك إنت", closed: "اتقفل لوحده" },
    script: [
  { who: "mariam.designs", net: "ig", text: "الكورس ده مناسب للمبتدئين؟", outcome: "auto", reply: "أيوه، بيبدأ من الصفر خالص 🙌 اللينك في البايو." },
  { who: "Ahmed Samir", net: "fb", text: "1", outcome: "closed" },
  { who: "nour_eldin", net: "ig", text: "طلبت من أسبوع ولسه موصلش", outcome: "owner" },
  { who: "Hana Adel", net: "fb", text: "الأسعار كام؟", outcome: "draft", reply: "الأسعار تبدأ من 450 جنيه، ابعتلنا رسالة ونقولك التفاصيل." },
  { who: "omar.codes", net: "ig", text: "شغل عالي جدًا 🔥", outcome: "auto", reply: "تسلم يا عمر ❤️" },
  { who: "Salma Hosny", net: "fb", text: "محتاجين مصمم فريلانس، ممكن نتكلم؟", outcome: "owner" },
] as DemoItem[],
  },
};

export const site = text<typeof ar>(ar, {
  title: "Skedix Agent · Your page's comments, answered",
  description: "Skedix brings Facebook and Instagram comments into one place, answers common questions in your brand's voice, and leaves complaints and job requests to you.",
  links: "Links",
  how: "How it works",
  what: "What it does",
  signIn: "Sign in",
  soon: "We're still trying it on our own pages. Subscriptions open soon",
  headline: "Your page's comments get answered, and you see only what matters.",
  lede: "Skedix brings Facebook and Instagram comments into one place, reads each one, and answers common questions in your brand's voice. Complaints and job requests are left to you.",
  steps: [
    { t: "Connect your page", d: "Sign in with Facebook and choose the page. The Instagram business account linked to it is connected on its own." },
    { t: "The assistant reads every comment", d: "It knows a question from praise, a complaint or a job request, and writes a reply the way you talk." },
    { t: "You decide", d: "Approve the reply with one press, edit it, or let the assistant answer only praise and common questions on its own." },
  ],
  whatTitle: "What it does for you",
  features: [
    { t: "One inbox", d: "Facebook and Instagram comments in one list, sorted and filtered, instead of going through every post." },
    { t: "Replies in your voice", d: "You tell it what the brand offers and how it talks, and it writes replies to match. You can edit a draft before you send it." },
    { t: "Common answers, ready", d: "Prices, dates, the link. You write the answer once, and it words it for each person's question." },
    { t: "Telegram alerts", d: "As soon as a job request or a complaint comes in, you get an alert on Telegram, so you miss neither." },
    { t: "One reply for many comments", d: "Pick 20 comments at once and send them one reply, with each person's name put in it." },
    { t: "Giveaway comments close themselves", d: "“1”, “🔥” and words another automation answers don't take your time or show in what's waiting for you." },
    { t: "A report every Saturday", d: "The week's best and weakest post and why, what people asked about, and ideas for the next posts." },
    { t: "Captions and a weekly plan", d: "Write the topic and get a caption ready for Facebook and Instagram, in your page's style." },
  ],
  controlTitle: "You stay in charge",
  controlLede: "The assistant saves your time. It doesn't speak for you without your knowing.",
  control: [
    "No reply is sent on its own unless you turn automatic replies on.",
    "Even then, it only answers praise and common questions by itself, and only when it's sure of the reply.",
    "Complaints and job requests always wait for you.",
    "There is a limit on automatic replies per hour, and banned words it never writes.",
  ],
  finalTitle: "Want to be among the first to try it?",
  finalLede: "Leave your email, and we'll write to you as soon as subscriptions open. WhatsApp and TikTok come after that.",
  legal: "Legal links",
  form: {
    email: "Your email",
    page: "Your page's link, if you like",
    submit: "Tell me when it's out",
    working: "Adding you...",
    note: "We'll send you one message only, when subscriptions open.",
    done: "You're on the list. We'll write to this email as soon as subscriptions open.",
    already: "This email is already on the list. We'll write to you as soon as we open.",
  },
  demo: {
    label: "An example of the inbox",
    head: "Inbox",
    example: "Example",
    reading: "Reading the comment...",
    outcome: { auto: "The assistant answered on its own", draft: "Reply ready, waiting for your approval", owner: "This one needs you", closed: "Closed on its own" },
    script: [
    { who: "mariam.designs", net: "ig", text: "Is this course good for beginners?", outcome: "auto", reply: "Yes, it starts from zero 🙌 The link is in our bio." },
    { who: "Ahmed Samir", net: "fb", text: "1", outcome: "closed" },
    { who: "nour_eldin", net: "ig", text: "I ordered a week ago and it still hasn't arrived", outcome: "owner" },
    { who: "Hana Adel", net: "fb", text: "How much is it?", outcome: "draft", reply: "Prices start at EGP 450. Send us a message and we'll give you the details." },
    { who: "omar.codes", net: "ig", text: "Great work 🔥", outcome: "auto", reply: "Thank you, Omar ❤️" },
    { who: "Salma Hosny", net: "fb", text: "We need a freelance designer, can we talk?", outcome: "owner" },
  ],
  },
});

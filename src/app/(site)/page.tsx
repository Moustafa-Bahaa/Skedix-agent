import { BusinessLine } from "@/app/BusinessInfo";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { CONTACT_EMAIL } from "../legal";
import Demo from "./home/Demo";
import s from "./home/home.module.css";
import WaitlistForm from "./home/WaitlistForm";

export const metadata: Metadata = {
  title: "Skedix Agent · كومنتات صفحتك بترد على نفسها",
  description:
    "Skedix بيجمع كومنتات فيسبوك وإنستجرام في مكان واحد، يرد على الأسئلة المتكررة بلهجة البراند بتاعك، ويسيبلك الشكاوى وطلبات الشغل.",
};
export const dynamic = "force-dynamic";

const STEPS = [
  { t: "اربط صفحتك", d: "بتدخل بحساب فيسبوك وتختار الصفحة. حساب إنستجرام البيزنس المربوط بيها بيتربط معاها لوحده." },
  { t: "المساعد يقرا كل كومنت", d: "بيعرف ده سؤال ولا مدح ولا شكوى ولا طلب شغل، ويكتب رد بنفس طريقة كلامك." },
  { t: "إنت تقرر", d: "توافق على الرد بضغطة، أو تعدّله، أو تسيب المساعد يرد لوحده على المدح والأسئلة المتكررة بس." },
];

const FEATURES = [
  { t: "صندوق وارد واحد", d: "كومنتات فيسبوك وإنستجرام في قايمة واحدة، متصنفة ومتفلترة، بدل ما تلف على كل بوست." },
  { t: "ردود بلهجتك", d: "بتكتبله البراند بيقدم إيه وبيتكلم إزاي، وكل مرة تعدّل رد بيتعلم منه للمرة الجاية." },
  { t: "الإجابات المتكررة جاهزة", d: "الأسعار، المواعيد، اللينك. بتكتب الإجابة مرة واحدة، وهو بيصيغها لكل واحد على حسب سؤاله." },
  { t: "تنبيه على تليجرام", d: "أول ما ييجي طلب شغل أو شكوى، بيوصلك تنبيه على تليجرام عشان متفوتش فرصة ولا عميل زعلان." },
  { t: "رد واحد لكومنتات كتير", d: "تختار 20 كومنت مرة واحدة وتبعتلهم رد، واسم كل واحد بيتحط في رده لوحده." },
  { t: "كومنتات المسابقات بتتقفل لوحدها", d: "«1» و«🔥» والكلمات اللي أوتوميشن تاني بيرد عليها مبتضيعش وقتك ولا بتظهر في اللي مستنيك." },
  { t: "تقرير كل سبت", d: "أحسن وأضعف بوست في الأسبوع والسبب، والناس كانت بتسأل عن إيه، وأفكار للبوستات الجاية." },
  { t: "كابشن وخطة أسبوع", d: "تكتب الموضوع، ياخد منك كابشن جاهز لفيسبوك وإنستجرام بنفس أسلوب صفحتك." },
];

const CONTROL = [
  "مفيش رد بيتبعت لوحده غير لما إنت تشغّل الرد التلقائي.",
  "حتى وهو شغال، بيرد لوحده على المدح والأسئلة المتكررة بس، ولما يكون متأكد من الرد.",
  "الشكاوى وطلبات الشغل دايمًا بتستناك إنت.",
  "فيه حد أقصى للردود التلقائية في الساعة، وكلمات ممنوعة عمره ما يكتبها.",
];

export default async function Home() {
  if (await currentUser()) redirect("/inbox");

  return (
    <div className={s.page}>
      <header className={s.nav}>
        <Link href="/" className={s.logo} aria-label="Skedix Agent">
          <span className={s.mark} aria-hidden="true">
            S
          </span>
          Skedix Agent
        </Link>
        <nav className={s.navLinks} aria-label="روابط">
          <a href="#how">بيشتغل إزاي</a>
          <a href="#features">بيعمل إيه</a>
          <Link href="/login" className={s.signin}>
            ادخل
          </Link>
        </nav>
      </header>

      <main>
        <section className={s.hero}>
          <div className={s.heroText}>
            <p className={s.soon}>لسه بنجربه على صفحاتنا، والاشتراكات هتفتح قريب</p>
            <h1>كومنتات صفحتك بترد على نفسها، وإنت بتشوف اللي يستاهل بس.</h1>
            <p className={s.lede}>
              Skedix بيجمع كومنتات فيسبوك وإنستجرام في مكان واحد، يقرا كل كومنت، ويرد على الأسئلة المتكررة بلهجة البراند بتاعك.
              والشكاوى وطلبات الشغل بيسيبهالك.
            </p>
            <WaitlistForm id="top" />
          </div>
          <Demo />
        </section>

        <section id="how" className={s.section}>
          <h2>بيشتغل إزاي</h2>
          <ol className={s.steps}>
            {STEPS.map((x, i) => (
              <li key={x.t}>
                <span className={s.stepNo} aria-hidden="true">
                  {(i + 1).toLocaleString("ar-EG-u-nu-latn")}
                </span>
                <h3>{x.t}</h3>
                <p>{x.d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="features" className={s.section}>
          <h2>بيعمل عنك إيه</h2>
          <dl className={s.features}>
            {FEATURES.map((f) => (
              <div key={f.t}>
                <dt>{f.t}</dt>
                <dd>{f.d}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={`${s.section} ${s.control}`}>
          <div>
            <h2>إنت اللي ماسك الدفة</h2>
            <p className={s.lede}>المساعد بيوفر وقتك، مش بيتكلم بالنيابة عنك من غير ما تعرف.</p>
          </div>
          <ul>
            {CONTROL.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>

        <section className={`${s.section} ${s.final}`}>
          <h2>عايز تبقى من أول الناس اللي تجربه؟</h2>
          <p className={s.lede}>سيب إيميلك، وأول ما الاشتراكات تفتح هنبعتلك. واتساب وتيك توك جايين بعد كده.</p>
          <WaitlistForm id="bottom" />
        </section>
      </main>

      <footer className={s.foot}>
        <span>Skedix Agent</span>
        <BusinessLine />
        <nav aria-label="روابط قانونية">
          <a href="/privacy">الخصوصية</a>
          <a href="/terms">الشروط</a>
          <a href="/data-deletion">حذف البيانات</a>
          <a href={`mailto:${CONTACT_EMAIL}`} dir="ltr">
            {CONTACT_EMAIL}
          </a>
        </nav>
      </footer>
    </div>
  );
}

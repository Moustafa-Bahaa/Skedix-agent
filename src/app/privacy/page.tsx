import type { Metadata } from "next";
import { Ar, CONTACT_EMAIL, En, LAST_UPDATED_AR, LAST_UPDATED_EN, LegalLinks } from "../legal";

export const metadata: Metadata = { title: "Privacy Policy · Skedix Agent" };

export default function PrivacyPage() {
  return (
    <main>
      <h1>سياسة الخصوصية · Privacy Policy</h1>
      <LegalLinks />

      <Ar>
        <p className="muted">آخر تحديث: {LAST_UPDATED_AR}</p>
        <p>
          Skedix Agent أداة يستخدمها صاحب صفحة BBCode على Facebook وحساب bb_code_ على Instagram لإدارة
          التعليقات على منشوراته.
        </p>
        <h3>ما البيانات التي نجمعها</h3>
        <ul>
          <li>نقرأ التعليقات الجديدة على صفحة BBCode وحساب bb_code_ فقط، عن طريق Meta Graph API.</li>
          <li>
            نحفظ في قاعدة بيانات (Supabase): نص التعليق، واسم صاحب التعليق ومعرّفه، ونص المنشور الذي عليه التعليق،
            ومسودات الردود، وسجل الردود التي تم إرسالها.
          </li>
        </ul>
        <h3>كيف نستخدمها</h3>
        <ul>
          <li>
            نرسل نص التعليق إلى Google Gemini لتصنيفه وكتابة مسودة رد. تعالج Google هذا النص حسب شروطها، وقد
            تستخدمه لتحسين خدماتها في الخطة المجانية.
          </li>
          <li>
            لا يُنشر أي رد إلا بعد موافقة صاحب الصفحة. إذا فعّل صاحب الصفحة الرد التلقائي، يُنشر الرد على المدح
            والأسئلة المتكررة فقط تلقائيًا، وكل ما عدا ذلك ينتظر موافقته.
          </li>
          <li>لا نبيع أي بيانات، ولا نشاركها لأغراض إعلانية.</li>
        </ul>
        <h3>حذف البيانات</h3>
        <p>
          يمكنك طلب حذف بياناتك بالتواصل مع صاحب الصفحة على <span className="ltr">{CONTACT_EMAIL}</span>. نحذف
          البيانات خلال 30 يومًا. التفاصيل في صفحة <a href="/data-deletion">حذف البيانات</a>.
        </p>
      </Ar>

      <En>
        <p className="muted">Last updated: {LAST_UPDATED_EN}</p>
        <p>
          Skedix Agent is a tool used by the owner of the BBCode Facebook Page and the bb_code_ Instagram account to
          manage comments on their posts.
        </p>
        <h3>What we collect</h3>
        <ul>
          <li>We read new comments on the BBCode Page and the bb_code_ account only, through the Meta Graph API.</li>
          <li>
            We store, in a Supabase database: the comment text, the commenter&apos;s name and ID, the text of the post
            the comment is on, AI reply drafts, and a log of replies that were sent.
          </li>
        </ul>
        <h3>How we use it</h3>
        <ul>
          <li>
            We send the comment text to Google Gemini to classify it and draft a reply. Google processes this text
            under its own terms and, on its free tier, may use it to improve its services.
          </li>
          <li>
            Replies are posted only after the Page owner approves them. If the owner turns on auto-reply, replies to
            praise and frequent questions only may be posted automatically; everything else waits for approval.
          </li>
          <li>We do not sell any data or share it for advertising.</li>
        </ul>
        <h3>Data deletion</h3>
        <p>
          You can ask for your data to be deleted by contacting the Page owner at {CONTACT_EMAIL}. Data is deleted
          within 30 days. See <a href="/data-deletion">Data deletion</a>.
        </p>
      </En>
    </main>
  );
}

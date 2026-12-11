import type { Metadata } from "next";
import { Ar, CONTACT_EMAIL, En, LAST_UPDATED_AR, LAST_UPDATED_EN, LegalLinks } from "../legal";

export const metadata: Metadata = { title: "Terms of Service · Skedix Agent" };

export default function TermsPage() {
  return (
    <main>
      <h1>شروط الاستخدام · Terms of Service</h1>
      <LegalLinks />

      <Ar>
        <p className="muted">آخر تحديث: {LAST_UPDATED_AR}</p>
        <ul>
          <li>
            Skedix Agent أداة خاصة يستخدمها صاحب صفحة BBCode على Facebook وحساب bb_code_ على Instagram للرد على
            التعليقات. ليست خدمة مفتوحة للجمهور.
          </li>
          <li>
            عندما تكتب تعليقًا على صفحة BBCode أو حساب bb_code_، قد يُعالج تعليقك كما هو موضح في{" "}
            <a href="/privacy">سياسة الخصوصية</a>، وقد تتلقى ردًا عليه.
          </li>
          <li>الردود قد تُكتب بمساعدة الذكاء الاصطناعي، وهي للمعلومة العامة فقط ولا تُعتبر وعدًا أو اتفاقًا.</li>
          <li>يحق لصاحب الصفحة إخفاء أو تجاهل التعليقات المسيئة أو المزعجة (السبام).</li>
          <li>استخدامك لـ Facebook و Instagram يخضع أيضًا لشروط Meta.</li>
          <li>قد نحدّث هذه الشروط، ويظهر تاريخ آخر تحديث أعلى الصفحة.</li>
          <li>
            للتواصل: <span className="ltr">{CONTACT_EMAIL}</span>
          </li>
        </ul>
      </Ar>

      <En>
        <p className="muted">Last updated: {LAST_UPDATED_EN}</p>
        <ul>
          <li>
            Skedix Agent is a private tool used by the owner of the BBCode Facebook Page and the bb_code_ Instagram
            account to reply to comments. It is not a public service.
          </li>
          <li>
            When you comment on the BBCode Page or the bb_code_ account, your comment may be processed as described in
            the <a href="/privacy">Privacy Policy</a>, and you may receive a reply.
          </li>
          <li>Replies may be written with the help of AI. They are general information only, not a promise or agreement.</li>
          <li>The Page owner may hide or ignore abusive comments and spam.</li>
          <li>Your use of Facebook and Instagram is also subject to Meta&apos;s terms.</li>
          <li>We may update these terms. The date of the last update is shown at the top.</li>
          <li>Contact: {CONTACT_EMAIL}</li>
        </ul>
      </En>
    </main>
  );
}

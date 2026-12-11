import type { Metadata } from "next";
import { Ar, CONTACT_EMAIL, En, LAST_UPDATED_AR, LAST_UPDATED_EN, LegalLinks } from "../../legal";

export const metadata: Metadata = { title: "Terms of Service · Skedix Agent" };

export default function TermsPage() {
  return (
    <main className="doc">
      <h1>شروط الاستخدام · Terms of Service</h1>
      <LegalLinks />

      <Ar>
        <p className="muted">آخر تحديث: {LAST_UPDATED_AR}</p>
        <ul>
          <li>
            Skedix Agent أداة لأصحاب الصفحات والبراندات، بتساعدهم يردوا على التعليقات والرسائل الخاصة على صفحاتهم في Facebook
            وحساباتهم في Instagram.
          </li>
          <li>
            عندما تكتب تعليقًا أو ترسل رسالة لصفحة تستخدم Skedix Agent، قد يُعالج تعليقك كما هو موضح في{" "}
            <a href="/privacy">سياسة الخصوصية</a>، وقد تتلقى ردًا عليه.
          </li>
          <li>الردود قد تُكتب بمساعدة الذكاء الاصطناعي، وهي للمعلومة العامة فقط ولا تُعتبر وعدًا أو اتفاقًا.</li>
          <li>يحق لصاحب الصفحة إخفاء أو تجاهل التعليقات المسيئة أو المزعجة (السبام).</li>
          <li>صاحب الصفحة مسؤول عن الردود اللي بيوافق عليها وبيبعتها من حسابه.</li>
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
            Skedix Agent is a tool that helps page owners and brands answer comments and private messages on their
            Facebook Pages and Instagram accounts.
          </li>
          <li>
            When you comment on, or message, a Page that uses Skedix Agent, your comment or message may be processed as described in
            the <a href="/privacy">Privacy Policy</a>, and you may receive a reply.
          </li>
          <li>Replies may be written with the help of AI. They are general information only, not a promise or agreement.</li>
          <li>The Page owner may hide or ignore abusive comments and spam.</li>
          <li>Page owners are responsible for the replies they approve and send from their accounts.</li>
          <li>Your use of Facebook and Instagram is also subject to Meta&apos;s terms.</li>
          <li>We may update these terms. The date of the last update is shown at the top.</li>
          <li>Contact: {CONTACT_EMAIL}</li>
        </ul>
      </En>
    </main>
  );
}

import type { Metadata } from "next";
import { Ar, CONTACT_EMAIL, En, LAST_UPDATED_AR, LAST_UPDATED_EN, LegalLinks } from "../../legal";

export const metadata: Metadata = { title: "Data Deletion · Skedix Agent" };

export default function DataDeletionPage() {
  return (
    <main className="doc">
      <h1>حذف البيانات · Data Deletion</h1>
      <LegalLinks />

      <Ar>
        <p className="muted">آخر تحديث: {LAST_UPDATED_AR}</p>
        <p>
          إذا علّقت أو أرسلت رسالة لصفحة تستخدم Skedix Agent، وتريد حذف بياناتك منه (نص التعليق أو الرسالة، واسمك
          ومعرّفك، ومسودات الردود):
        </p>
        <ol>
          <li>
            أرسل بريدًا إلى <span className="ltr">{CONTACT_EMAIL}</span> بعنوان &quot;Data deletion request&quot;.
          </li>
          <li>اكتب اسمك على Facebook أو اسم المستخدم على Instagram، واسم الصفحة، ورابط التعليق إن أمكن.</li>
          <li>نحذف بياناتك خلال 30 يومًا، ونرد عليك برسالة تأكيد.</li>
        </ol>
        <p className="muted">
          حذف التعليق أو الرسالة من Facebook أو Instagram لا يحذف نسختنا تلقائيًا، لذلك أرسل الطلب حتى لو حذفت التعليق.
        </p>
      </Ar>

      <En>
        <p className="muted">Last updated: {LAST_UPDATED_EN}</p>
        <p>
          If you commented on or messaged a Page that uses Skedix Agent and want your data deleted from it (comment or
          message text, your name and ID, and reply drafts):
        </p>
        <ol>
          <li>Email {CONTACT_EMAIL} with the subject &quot;Data deletion request&quot;.</li>
          <li>Include your Facebook name or Instagram username, the Page name, and a link to the comment if you can.</li>
          <li>We delete your data within 30 days and reply to confirm.</li>
        </ol>
        <p className="muted">
          Deleting the comment or message on Facebook or Instagram does not remove our copy automatically, so please send the
          request even if you deleted the comment.
        </p>
      </En>
    </main>
  );
}

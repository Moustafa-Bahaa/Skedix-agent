import type { Metadata } from "next";
import { BUSINESS } from "../../BusinessInfo";
import { Ar, CONTACT_EMAIL, En, LAST_UPDATED_AR, LAST_UPDATED_EN, LegalLinks } from "../../legal";

export const metadata: Metadata = { title: "Privacy Policy · Skedix Agent" };

export default function PrivacyPage() {
  return (
    <main className="doc">
      <h1>سياسة الخصوصية · Privacy Policy</h1>
      <LegalLinks />

      <Ar>
        <p className="muted">آخر تحديث: {LAST_UPDATED_AR}</p>
        <p>
          Skedix Agent أداة بيستخدمها أصحاب الصفحات والبراندات للرد على التعليقات والرسائل الخاصة على صفحاتهم في Facebook
          وحساباتهم في Instagram من مكان واحد. بيقدّمها {BUSINESS.nameAr}، وهو المسؤول عن البيانات.
        </p>
        <h3>البيانات اللي بنجمعها</h3>
        <ul>
          <li>بيانات حساب صاحب الصفحة: الإيميل، وبيانات الدخول بجوجل لو استخدمها.</li>
          <li>
            لما صاحب الصفحة يربط صفحته، بنحفظ معرّف الصفحة واسمها وحساب Instagram المربوط بيها، ورمز الوصول الخاص بالصفحة
            مشفّر.
          </li>
          <li>
            من الصفحات المربوطة بس، وعن طريق Meta Graph API: نص التعليقات والرسائل الخاصة الجديدة، واسم صاحبها ومعرّفه، ونص
            المنشور اللي عليه التعليق، والردود اللي اتبعتت.
          </li>
          <li>مسودات الردود اللي بيكتبها الذكاء الاصطناعي، والتعديلات اللي صاحب الصفحة بيعملها عليها.</li>
          <li>لو صاحب الصفحة فعّل تنبيهات Telegram، بنحفظ معرّف المحادثة بتاعه على Telegram.</li>
        </ul>
        <h3>بنستخدمها في إيه</h3>
        <ul>
          <li>عشان نعرض التعليقات والرسائل لصاحب الصفحة في صندوق وارد واحد، وعشان يرد عليها.</li>
          <li>
            بنبعت نص التعليق أو الرسالة لـ Google Gemini، أو Anthropic Claude لو صاحب الصفحة اختاره، عشان يتصنف ويتكتب له
            مسودة رد. Google بتعالج النص حسب شروطها، وممكن تستخدمه لتحسين خدماتها في الخطة المجانية.
          </li>
          <li>
            مفيش رد بيتنشر إلا بعد موافقة صاحب الصفحة. لو فعّل الرد التلقائي، الرد على المدح والأسئلة المتكررة بس هو اللي
            ممكن يتبعت تلقائي، وأي حاجة تانية بتستنى موافقته.
          </li>
          <li>مش بنبيع أي بيانات، ومش بنشاركها لأغراض إعلانية، ومش بنستخدمها في أي حاجة غير الخدمة دي.</li>
        </ul>
        <h3>الحماية والاحتفاظ</h3>
        <ul>
          <li>البيانات متخزنة في Supabase، ورموز الوصول متشفرة، والوصول ليها من السيرفر بس.</li>
          <li>كل براند بيشوف بيانات صفحاته بس.</li>
          <li>لما صاحب الصفحة يفصل صفحته، رمز الوصول بيتمسح على طول، ومش بيوصلنا منها أي حاجة جديدة.</li>
        </ul>
        <h3>حذف البيانات</h3>
        <p>
          تقدر تطلب حذف بياناتك بالتواصل معانا على <span className="ltr">{CONTACT_EMAIL}</span>. بنحذف البيانات خلال 30
          يومًا. التفاصيل في صفحة <a href="/data-deletion">حذف البيانات</a>.
        </p>
      </Ar>

      <En>
        <p className="muted">Last updated: {LAST_UPDATED_EN}</p>
        <p>
          Skedix Agent is a tool page owners and brands use to answer comments and private messages on their Facebook Pages
          and Instagram accounts from one place. It is provided by {BUSINESS.nameEn}, who is responsible for the data.
        </p>
        <h3>What we collect</h3>
        <ul>
          <li>The page owner&apos;s account data: email address, and Google sign-in details if they use it.</li>
          <li>
            When an owner connects a Page, we store the Page id and name, the Instagram account linked to it, and the Page
            access token, encrypted.
          </li>
          <li>
            From connected Pages only, through the Meta Graph API: the text of new comments and private messages, the
            sender&apos;s name and ID, the text of the post a comment is on, and the replies sent.
          </li>
          <li>AI reply drafts, and the edits the owner makes to them.</li>
          <li>If the owner turns on Telegram alerts, their Telegram chat ID.</li>
        </ul>
        <h3>How we use it</h3>
        <ul>
          <li>To show comments and messages to the page owner in one inbox, so they can reply.</li>
          <li>
            We send the text of a comment or message to Google Gemini, or Anthropic Claude if the owner chooses it, to
            classify it and draft a reply. Google processes this text under its own terms and, on its free tier, may use
            it to improve its services.
          </li>
          <li>
            Replies are posted only after the page owner approves them. If the owner turns on auto-reply, only replies to
            praise and frequent questions may be sent automatically; everything else waits for approval.
          </li>
          <li>We do not sell any data, share it for advertising, or use it for anything other than this service.</li>
        </ul>
        <h3>Security and retention</h3>
        <ul>
          <li>Data is stored in Supabase, access tokens are encrypted, and only the server can read them.</li>
          <li>Each brand sees only its own Pages&apos; data.</li>
          <li>When an owner disconnects a Page, its access token is deleted at once and nothing new is received from it.</li>
        </ul>
        <h3>Data deletion</h3>
        <p>
          You can ask for your data to be deleted by contacting us at {CONTACT_EMAIL}. Data is deleted within 30 days. See{" "}
          <a href="/data-deletion">Data deletion</a>.
        </p>
      </En>
    </main>
  );
}

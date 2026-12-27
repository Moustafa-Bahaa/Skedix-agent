import { BusinessLine } from "./BusinessInfo";

/** Shared bits for the public legal pages (/privacy, /terms, /data-deletion). */

export const CONTACT_EMAIL = "moustafabahaa2060@gmail.com";
export const LAST_UPDATED_AR = "27 ديسمبر 2026";
export const LAST_UPDATED_EN = "December 27, 2026";

export function LegalLinks() {
  return (
    <div className="muted">
      <a href="/privacy">Privacy · الخصوصية</a> · <a href="/terms">Terms · الشروط</a> ·{" "}
      <a href="/data-deletion">Data deletion · حذف البيانات</a>
      <div dir="rtl">
        <BusinessLine />
      </div>
    </div>
  );
}

export function Ar({ children }: { children: React.ReactNode }) {
  return (
    <section className="panel" lang="ar" dir="rtl">
      {children}
    </section>
  );
}

export function En({ children }: { children: React.ReactNode }) {
  return (
    <section className="panel" lang="en" dir="ltr">
      {children}
    </section>
  );
}

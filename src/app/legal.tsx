/** Shared bits for the public legal pages (/privacy, /terms, /data-deletion). */

export const CONTACT_EMAIL = "moustafabahaa2060@gmail.com";
export const LAST_UPDATED_AR = "11 ديسمبر 2026";
export const LAST_UPDATED_EN = "December 11, 2026";

export function LegalLinks() {
  return (
    <p className="muted">
      <a href="/privacy">Privacy · الخصوصية</a> · <a href="/terms">Terms · الشروط</a> ·{" "}
      <a href="/data-deletion">Data deletion · حذف البيانات</a>
    </p>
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

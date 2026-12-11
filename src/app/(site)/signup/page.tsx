import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../AuthForm";

export const metadata: Metadata = { title: "حساب جديد · Skedix Agent" };

export default function SignupPage() {
  return (
    <main className="auth">
      <div className="panel">
        <div className="brand-mark" style={{ padding: 0 }}>
          <div className="logo" aria-hidden="true">S</div>
          <div>
            <h1>حساب جديد</h1>
            <p className="muted">كومنتات ورسايل صفحاتك في مكان واحد، وردود جاهزة تراجعها وتبعتها.</p>
          </div>
        </div>
        <AuthForm mode="signup" next="/onboarding" />
        <p className="muted">
          عندك حساب؟ <Link href="/login">ادخل</Link>
        </p>
        <p className="muted">
          لما تعمل حساب، إنت موافق على <a href="/terms">الشروط</a> و<a href="/privacy">سياسة الخصوصية</a>.
        </p>
      </div>
    </main>
  );
}

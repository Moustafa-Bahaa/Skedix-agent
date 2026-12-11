import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../AuthForm";

export const metadata: Metadata = { title: "تسجيل الدخول · Skedix Agent" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = sp.next?.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/inbox";
  return (
    <main className="auth">
      <div className="panel">
        <div className="brand-mark" style={{ padding: 0 }}>
          <div className="logo" aria-hidden="true">S</div>
          <div>
            <h1>أهلًا بيك تاني</h1>
            <p className="muted">ادخل على صندوق الوارد بتاعك.</p>
          </div>
        </div>
        {sp.error && <div className="notice bad">اللينك ده خلص أو اتستخدم قبل كده. سجّل دخول من هنا.</div>}
        <AuthForm mode="login" next={next} />
        <p className="muted">
          معندكش حساب؟ <Link href="/signup">اعمل حساب</Link>
        </p>
      </div>
    </main>
  );
}

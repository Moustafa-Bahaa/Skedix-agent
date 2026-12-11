import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Skedix Agent",
  description: "AI agent for BBCode pages",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <div className="shell">
          <nav>
            <span className="brand">Skedix Agent · BBCode</span>
            <Link href="/">الرئيسية</Link>
            <Link href="/approvals">الموافقات</Link>
            <Link href="/captions">الكابشن والخطة</Link>
            <Link href="/reports">التقارير</Link>
          </nav>
          {children}
          <footer>
            <Link href="/privacy">الخصوصية · Privacy</Link>
            <Link href="/terms">الشروط · Terms</Link>
            <Link href="/data-deletion">حذف البيانات · Data deletion</Link>
          </footer>
        </div>
      </body>
    </html>
  );
}

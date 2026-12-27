import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth";
import { Icon, NAV } from "../SideNav";
import { PageHead } from "../ui";

export const metadata: Metadata = { title: "المزيد · Skedix Agent" };

/** What doesn't fit in the phone's bottom bar. */
export default async function MorePage() {
  const { ws, user } = await requirePage();
  return (
    <div className="main">
      <div className="panel page">
        <PageHead title="المزيد" hint={ws.name} />
        <nav className="more" aria-label="كل الأقسام">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}>
              <Icon d={n.icon} size={22} />
              {n.label}
            </Link>
          ))}
        </nav>
        <section className="section" aria-label="حسابك">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="muted ltr">{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="btn small" type="submit">
                اخرج
              </button>
            </form>
          </div>
          <div className="row muted" style={{ gap: 16 }}>
            <a href="/privacy">الخصوصية</a>
            <a href="/terms">الشروط</a>
            <a href="/data-deletion">حذف البيانات</a>
          </div>
        </section>
      </div>
    </div>
  );
}

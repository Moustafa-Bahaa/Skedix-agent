import Link from "next/link";
import { commentStatsSince, listInbox } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function Home() {
  let error: string | null = null;
  let pending = 0;
  let flagged = 0;
  let stats = { total: 0, autoReplied: 0, approved: 0, byCategory: {} as Record<string, number> };

  try {
    const brandId = env().BRAND_ID;
    const inbox = await listInbox(brandId, 200);
    pending = inbox.filter((i) => i.draft).length;
    flagged = inbox.filter((i) => !i.draft).length;
    stats = await commentStatsSince(brandId, new Date(Date.now() - 7 * 86400_000).toISOString());
  } catch (e) {
    error = String(e);
  }

  return (
    <main>
      <h1>أهلاً يا Mb</h1>
      {error && (
        <div className="card">
          <b>الإعدادات لسه ناقصة.</b>
          <p className="muted ltr">{error}</p>
          <p className="muted">راجع خطوات الإعداد في README وملف .env.example.</p>
        </div>
      )}
      <div className="grid">
        <div className="card">
          <div className="muted">ردود مستنية موافقتك</div>
          <div className="stat">{pending}</div>
          <Link href="/approvals">افتح الموافقات</Link>
        </div>
        <div className="card">
          <div className="muted">كومنتات محتاجاك إنت (شكاوى وطلبات شغل)</div>
          <div className="stat">{flagged}</div>
        </div>
        <div className="card">
          <div className="muted">كومنتات آخر 7 أيام</div>
          <div className="stat">{stats.total}</div>
          <div className="muted">
            رد تلقائي: {stats.autoReplied} · بموافقتك: {stats.approved}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="muted">الرد التلقائي دلوقتي</div>
        <div>{process.env.AUTO_REPLY_ENABLED === "true" ? "شغّال (للمدح والأسئلة المتكررة بس)" : "مقفول: كل رد بيستنى موافقتك"}</div>
      </div>
    </main>
  );
}

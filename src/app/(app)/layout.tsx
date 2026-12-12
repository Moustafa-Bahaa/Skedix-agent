import { requirePage } from "@/lib/auth";
import { countWaiting, listChannels } from "@/lib/db";
import SideNav, { TabBar } from "./SideNav";
import WorkspaceSwitcher from "./WorkspaceSwitcher";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ws, workspaces, user } = await requirePage();
  const [channels, waiting] = await Promise.all([listChannels(ws.id), countWaiting(ws.id)]);
  const active = channels.filter((c) => c.status === "active");

  return (
    <div className="app">
      <aside className="side" aria-label="القائمة الجانبية">
        <div className="brand-mark">
          <div className="logo" aria-hidden="true">
            {ws.name.charAt(0).toUpperCase()}
          </div>
          <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.3, minWidth: 0 }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>Skedix Agent</span>
            <WorkspaceSwitcher current={ws.id} options={workspaces.map((w) => ({ id: w.id, name: w.name }))} />
          </div>
        </div>

        <SideNav waiting={waiting.all} />

        <div className="group">
          <span className="label">حسب المنصة</span>
          <a className="link" href="/inbox">
            <span className="row" style={{ gap: 10 }}>
              <span className="dot all" aria-hidden="true" />
              كل المنصات
            </span>
            {waiting.all > 0 && <span className="count soft" title="مستنيين ردك">{waiting.all}</span>}
          </a>
          <a className="link" href="/inbox?p=facebook">
            <span className="row" style={{ gap: 10 }}>
              <span className="dot fb" aria-hidden="true" />
              فيسبوك
            </span>
            {waiting.facebook > 0 && <span className="count soft" title="مستنيين ردك">{waiting.facebook}</span>}
          </a>
          <a className="link" href="/inbox?p=instagram">
            <span className="row" style={{ gap: 10 }}>
              <span className="dot ig" aria-hidden="true" />
              إنستجرام
            </span>
            {waiting.instagram > 0 && <span className="count soft" title="مستنيين ردك">{waiting.instagram}</span>}
          </a>
        </div>

        <div className="group">
          <span className="label">الحسابات المربوطة</span>
          {active.map((c) => (
            <div className="acct" key={c.id}>
              <span>
                {c.platform === "instagram" ? `${c.username ?? c.name} على إنستجرام` : `${c.name} على فيسبوك`}
              </span>
              <span className="live" aria-label="متوصل" />
            </div>
          ))}
          {!active.length && (
            <a className="acct" href="/settings">
              اربط صفحة فيسبوك
            </a>
          )}
          <div className="acct muted">
            <span>واتساب وتيك توك</span>
            <span>قريبًا</span>
          </div>
        </div>

        <div className="foot">
          <span className="muted ltr" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
            {user.email}
          </span>
          <form action="/auth/signout" method="post">
            <button className="btn small" type="submit">
              اخرج
            </button>
          </form>
          <div className="legal">
            <a href="/privacy">الخصوصية</a>
            <a href="/terms">الشروط</a>
            <a href="/data-deletion">حذف البيانات</a>
          </div>
        </div>
      </aside>
      {children}
      <TabBar waiting={waiting.all} />
    </div>
  );
}

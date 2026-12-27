import { requirePage } from "@/lib/auth";
import { countWaiting } from "@/lib/db";
import { pendingApprovals } from "@/modules/approvals/view";
import { ToastProvider } from "@/ui/Toast";
import SideNav, { TabBar } from "./SideNav";
import WorkspaceSwitcher from "./WorkspaceSwitcher";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ws, workspaces, user } = await requirePage();
  const [waiting, approvals] = await Promise.all([countWaiting(ws.id), pendingApprovals(ws)]);
  const badges = { waiting: waiting.all, approvals };

  return (
    <ToastProvider closeLabel="اقفل">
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

        <SideNav {...badges} />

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
      <TabBar {...badges} />
    </div>
    </ToastProvider>
  );
}

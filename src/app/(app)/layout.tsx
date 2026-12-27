import Link from "next/link";
import { getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { shell } from "@/i18n/text/shell";
import { requirePage } from "@/lib/auth";
import { countWaiting, listChannels } from "@/lib/db";
import { pendingApprovals } from "@/modules/approvals/view";
import { ToastProvider } from "@/ui/Toast";
import { SideNav, TabBar } from "./_shell/Nav";
import s from "./_shell/shell.module.css";
import { Notifications, Profile, Search } from "./_shell/TopBar";
import WorkspaceMenu from "./_shell/WorkspaceMenu";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { ws, workspaces, user, role } = await requirePage();
  const [t, c, waiting, approvals, channels] = await Promise.all([getText(shell), getText(common), countWaiting(ws.id), pendingApprovals(ws), listChannels(ws.id)]);
  const badges = { waiting: waiting.all, approvals };
  const broken = channels.filter((x) => x.status === "error" || (x.status === "active" && x.error)).map((x) => ({ id: x.id, name: x.username ?? x.name }));
  const switcher = <WorkspaceMenu current={{ id: ws.id, name: ws.name, role }} options={workspaces.map((w) => ({ id: w.id, name: w.name, role: w.role }))} />;

  return (
    <ToastProvider closeLabel={c.close}>
      <a href="#content" className={s.skip}>
        {t.skip}
      </a>
      <div className={s.app}>
        <aside className={s.side}>
          <Link href="/overview" className={s.brand}>
            <span className={s.mark} aria-hidden="true">
              S
            </span>
            {c.product}
          </Link>
          {switcher}
          <SideNav {...badges} />
        </aside>
        <div className={s.body}>
          <header className={s.top}>
            <Search />
            <div className={s.onPhone}>{switcher}</div>
            <Notifications conversations={waiting.all} approvals={approvals} broken={broken} />
            <Profile email={user.email} />
          </header>
          {children}
        </div>
      </div>
      <TabBar {...badges} />
    </ToastProvider>
  );
}

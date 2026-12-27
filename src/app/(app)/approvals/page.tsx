import type { Metadata } from "next";
import { getText } from "@/i18n/server";
import { approvals } from "@/i18n/text/approvals";
import { requirePage } from "@/lib/auth";
import { getDraft } from "@/lib/db";
import { listMembers } from "@/lib/members";
import { approvalQueue, pendingApprovals } from "@/modules/approvals/view";
import { log } from "@/shared/log";
import type { ApprovalStatus } from "@/shared/types";
import { Card } from "@/ui/Card";
import { Page, PageHead } from "@/ui/Page";
import { Empty } from "@/ui/State";
import { Tabs } from "@/ui/Tabs";
import Requests, { type Shown } from "./Requests";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(approvals)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

/** Each tab by the states it holds. */
const TABS: Record<string, ApprovalStatus[]> = { pending: ["pending"], approved: ["executed", "approved"], rejected: ["rejected"], expired: ["expired", "cancelled"], failed: ["execution_failed"] };
type Tab = "pending" | "approved" | "rejected" | "expired" | "failed";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const [{ ws, role }, sp, t] = await Promise.all([requirePage(), searchParams, getText(approvals)]);
  const on = (Object.hasOwn(TABS, sp.v ?? "") ? sp.v : "pending") as Tab;
  const rows = (await Promise.all(TABS[on].map((status) => approvalQueue(ws, role, status)))).flat();
  const pending = await pendingApprovals(ws); // after the list, which first closes what expired
  const team = rows.some((v) => v.request.created_by || v.request.decided_by) ? await listMembers(ws.id).catch((err) => (log.error("[approvals] team not read:", err), [])) : [];
  const people = Object.fromEntries(team.map((m) => [m.id, m.email?.split("@")[0] ?? m.id.slice(0, 4)]));
  const views: Shown[] = await Promise.all(
    rows.map(async (v) => {
      // Only where someone still has to judge the reply.
      const draft = on === "pending" && v.request.draft_id ? await getDraft(v.request.draft_id).catch((err) => (log.error("[approvals] sources not read:", err), null)) : null;
      return { ...v, sources: (draft?.sources ?? []).map(({ id, kind, title }) => ({ id, kind, title })) };
    }),
  );
  return (
    <Page>
      <PageHead title={t.title} hint={t.hint} />
      <Tabs label={t.tabsLabel} on={on} items={(Object.keys(TABS) as Tab[]).map((id) => ({ id, label: t.tabs[id], href: id === "pending" ? "/approvals" : `/approvals?v=${id}`, count: id === "pending" ? pending : undefined }))} />
      <Requests
        key={on} views={views} people={people}
        empty={
          <Card as="div">
            <Empty icon="badge-check" title={t.empty[on].title}>
              {t.empty[on].hint}
            </Empty>
          </Card>
        }
      />
      {views.length >= 100 && <p style={{ color: "var(--color-text-muted)", textAlign: "center" }}>{t.latest}</p>}
    </Page>
  );
}

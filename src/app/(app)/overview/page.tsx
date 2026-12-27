import type { Metadata } from "next";
import { requirePage } from "@/lib/auth";
import { countBacklog, listChannels } from "@/lib/db";
import { readAgentStats } from "@/modules/analytics/agent";
import { inboxOverview } from "@/modules/analytics/overview";
import { pendingApprovals } from "@/modules/approvals/view";
import { log } from "@/shared/log";
import { num, percent, seconds } from "../format";
import Overview from "../inbox/Overview";
import { Stats } from "../ui";

export const metadata: Metadata = { title: "نظرة عامة · Skedix Agent" };
export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const { ws } = await requirePage();
  const [data, backlog, channels, approvals, agent] = await Promise.all([
    inboxOverview(ws.id),
    countBacklog(ws.id),
    listChannels(ws.id),
    pendingApprovals(ws),
    readAgentStats(ws.id, 7).catch((err) => (log.error("[overview] agent not counted:", err), null)),
  ]);
  const broken = channels.filter((c) => c.status === "error" || (c.status === "active" && c.error));
  return (
    <div className="main">
      <main className="panel" style={{ flex: "1 1 100%", display: "flex" }}>
        <Overview data={data} backlog={backlog} brandName={ws.name} connected={channels.some((c) => c.status === "active")}>
          {broken.length > 0 && (
            <a className="notice bad" href="/accounts">
              {broken.map((c) => c.username ?? c.name).join("، ")}: محتاج يتربط تاني، والكومنتات الجديدة منه مش بتوصل.
            </a>
          )}
          {agent && agent.runs > 0 && (
            <section className="ov-agent" aria-labelledby="ov-agent">
              <h3 id="ov-agent">المساعد الأسبوع ده</h3>
              <Stats
                items={[
                  { label: "رسايل اشتغل عليها", value: num(agent.runs) },
                  { label: "خلصت من غير مشاكل", value: percent(agent.successRate) },
                  { label: "متوسط الوقت", value: seconds(agent.avgSeconds) },
                  { label: "مستنية موافقتك", value: num(approvals), warn: approvals > 0 },
                ]}
              />
              <a href="/agent">افتح مركز المساعد</a>
            </section>
          )}
        </Overview>
      </main>
    </div>
  );
}

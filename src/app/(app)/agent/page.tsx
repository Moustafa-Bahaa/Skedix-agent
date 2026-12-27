import type { Metadata } from "next";
import Link from "next/link";
import { listExecutions, findExecution } from "@/lib/agent-log";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { listChannels } from "@/lib/db";
import { toolCallsOf } from "@/lib/tool-log";
import { readAgentStats } from "@/modules/analytics/agent";
import { readHealth } from "@/modules/analytics/health";
import { approvalQueue, pendingApprovals } from "@/modules/approvals/view";
import { workspaceRules } from "@/modules/knowledge/retrieve";
import { autonomyOf, policyOf, PolicySettings } from "@/modules/policy/settings";
import { tools } from "@/modules/tools/catalog";
import { isUuid } from "@/shared/text";
import { dateTime, num, percent, seconds } from "../format";
import { Empty, PageHead, Stats, Subnav } from "../ui";
import Approvals from "./Approvals";
import Autonomy from "./Autonomy";
import BrandForm from "./BrandForm";
import Health from "./Health";
import { PERMISSION, TOOL } from "./labels";
import Run, { endingOf } from "./Run";

export const metadata: Metadata = { title: "مركز المساعد · Skedix Agent" };
export const dynamic = "force-dynamic";

type SP = { s?: string; r?: string; v?: string };

export default async function AgentPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { ws, role } = await requirePage();
  const sp = await searchParams;
  const canEdit = role !== "member";
  const pending = await pendingApprovals(ws);
  const sections = [
    { id: "status", label: "الحالة والاستقلالية" },
    { id: "approvals", label: "الموافقات", count: pending },
    { id: "activity", label: "سجل الشغل" },
    { id: "health", label: "الأداء" },
    { id: "instructions", label: "التعليمات" },
    { id: "tools", label: "الأدوات" },
  ];
  const on = sections.find((x) => x.id === sp.s)?.id ?? "status";

  return (
    <div className="main">
      <main className="panel page">
        <PageHead title="مركز المساعد" hint="بيعمل إيه، ومسموحله بإيه، وإيه اللي مستني قرارك." />
        <Subnav base="/agent" sections={sections} on={on} label="أقسام مركز المساعد" />
        {on === "status" && <Status />}
        {on === "approvals" && <Queue />}
        {on === "activity" && <Activity />}
        {on === "health" && <Monitoring />}
        {on === "instructions" && <Instructions />}
        {on === "tools" && <Tools />}
      </main>
    </div>
  );

  async function Status() {
    const [stats, channels] = await Promise.all([readAgentStats(ws.id, 7), listChannels(ws.id)]);
    const connected = channels.some((c) => c.status === "active");
    const settings = policyOf(ws);
    const level = autonomyOf(ws);
    return (
      <>
        <p className={`agent-state ${connected ? "" : "off"}`}>
          <span className="live" aria-hidden="true" />
          {!connected ? "واقف: مفيش حساب مربوط" : level === "semi_autonomous" ? "شغال، وبيرد على السهل لوحده" : "شغال، وبيقترح بس"}
        </p>
        {!settings && <div className="notice bad">القواعد المحفوظة مش مقروءة، فالمساعد مش بيبعت أي حاجة لوحده. راجع الإعدادات تحت واحفظها من جديد.</div>}
        <Stats
          items={[
            { label: "رسايل في 7 أيام", value: num(stats.runs) },
            { label: "خلصت من غير مشاكل", value: percent(stats.successRate), note: stats.failed ? `${num(stats.failed)} فيها مشكلة` : undefined, warn: stats.successRate !== null && stats.successRate < 0.9 },
            { label: "متوسط الوقت", value: seconds(stats.avgSeconds) },
            { label: "ردود من غير تدخل", value: percent(stats.automationRate), note: `${num(stats.repliesOut.auto)} من ${num(stats.repliesOut.auto + stats.repliesOut.people)}` },
            { label: "اقتراحات اتوافق عليها", value: percent(stats.approvals.rate), note: stats.approvals.rejected ? `${num(stats.approvals.rejected)} اترفض` : undefined },
          ]}
        />
        <Autonomy level={level} settings={settings ?? PolicySettings.parse({})} canEdit={canEdit} />
      </>
    );
  }

  async function Monitoring() {
    const [stats, health] = await Promise.all([readAgentStats(ws.id, 7), readHealth(ws.id, 7)]);
    return <Health health={health} stats={stats} />;
  }

  async function Queue() {
    const all = sp.v === "all";
    const views = await approvalQueue(ws, role, all ? null : "pending");
    return (
      <>
        <div className="kinds">
          <Link href="/agent?s=approvals" className={all ? "" : "on"} aria-current={all ? undefined : "true"}>
            مستنية قرارك
          </Link>
          <Link href="/agent?s=approvals&v=all" className={all ? "on" : ""} aria-current={all ? "true" : undefined}>
            كل القرارات
          </Link>
        </div>
        {all && !views.length ? <Empty>لسه مفيش طلبات موافقة.</Empty> : <Approvals key={String(all)} views={views} />}
      </>
    );
  }

  async function Activity() {
    if (isUuid(sp.r ?? "")) {
      const run = await findExecution(ws.id, sp.r!);
      if (run) return <Run run={run} calls={await toolCallsOf(ws.id, run.id)} />;
    }
    const trouble = sp.v === "trouble";
    const runs = await listExecutions(ws.id, { limit: 60, ...(trouble ? { status: ["failed", "timed_out", "limit_reached", "interrupted", "uncertain"] } : {}) });
    return (
      <>
        <div className="kinds">
          <Link href="/agent?s=activity" className={trouble ? "" : "on"} aria-current={trouble ? undefined : "true"}>
            الكل
          </Link>
          <Link href="/agent?s=activity&v=trouble" className={trouble ? "on" : ""} aria-current={trouble ? "true" : undefined}>
            فيها مشكلة
          </Link>
          <span className="muted hint">السجل بيتحفظ 30 يوم</span>
        </div>
        {runs.length ? (
          <ul className="lines">
            {runs.map((r) => {
              const e = endingOf(r.status);
              return (
                <li key={r.id}>
                  <Link href={`/agent?s=activity&r=${r.id}`}>
                    <span className={`tag tone-${e.tone}`}>{e.label}</span>
                    <span>{num(r.steps.length)} خطوات</span>
                    <span className="muted">{seconds(r.finished_at ? (Date.parse(r.finished_at) - Date.parse(r.created_at)) / 1000 : null)}</span>
                    <span className="muted spacer">{dateTime(r.created_at)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>{trouble ? "مفيش مشاكل في آخر 30 يوم." : "المساعد لسه مااشتغلش على حاجة."}</Empty>
        )}
      </>
    );
  }

  async function Instructions() {
    const brand = brandOf(ws);
    const rules = await workspaceRules(ws.id);
    return (
      <>
        <section className="section" aria-labelledby="in-rules">
          <div className="row">
            <div>
              <h2 id="in-rules">قواعد الرد</h2>
              <p className="muted">بتتطبق على كل رد. {canEdit && "بتتضاف وتتعدل من قاعدة المعرفة."}</p>
            </div>
            <Link className="btn small spacer" href="/knowledge?s=rules">
              عدّل القواعد
            </Link>
          </div>
          {rules.guidelines.length + rules.restricted.length > 0 ? (
            <ul className="lines">
              {rules.guidelines.map((g) => (
                <li key={g.id}>
                  <span>{g.title}</span>
                </li>
              ))}
              {rules.restricted.map((t) => (
                <li key={t.id}>
                  <span className="tag complaint">ممنوع</span>
                  <span>{t.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">لسه مفيش قواعد.</p>
          )}
        </section>
        <BrandForm canEdit={canEdit} brand={brand} />
      </>
    );
  }

  async function Tools() {
    return (
      <section className="section" aria-labelledby="tl">
        <div>
          <h2 id="tl">الأدوات</h2>
          <p className="muted">كل اللي المساعد يقدر يعمله. أي حاجة بتظهر للناس بتعدي على قواعدك الأول، ومفيش أداة بتشتغل من غير ما تتسجل.</p>
        </div>
        <ul className="lines">
          {tools.describe().map((t) => {
            const label = TOOL[t.name as keyof typeof TOOL];
            return (
              <li key={t.name}>
                <span>
                  <b>{label?.label ?? t.name}</b>
                  <span className="muted">{label?.what}</span>
                </span>
                <span className="spacer row" style={{ gap: 6 }}>
                  <span className={`tag${t.risk === "high" ? " tone-wait" : ""}`}>{t.approval === "always" ? "بموافقة شخص دايمًا" : t.risk === "high" ? "بتعدي على قواعدك الأول" : "لوحده"}</span>
                  <span className="sr">{t.permissions.map((p) => PERMISSION[p]).join("، ")}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
}

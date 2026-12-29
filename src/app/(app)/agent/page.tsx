import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { playgroundOpen } from "@/config";
import { getFormat, getLocale, getText } from "@/i18n/server";
import { agent } from "@/i18n/text/agent";
import { endingLabel, endingTone, records } from "@/i18n/text/records";
import { findExecution, listExecutions } from "@/lib/agent-log";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { findConversationsById, listChannels } from "@/lib/db";
import { observing } from "@/lib/processing-mode";
import { toolCallsOf } from "@/lib/tool-log";
import { readAgentStats } from "@/modules/analytics/agent";
import { readHealth } from "@/modules/analytics/health";
import { pendingApprovals } from "@/modules/approvals/view";
import { workspaceRules } from "@/modules/knowledge/retrieve";
import { autonomyOf, policyOf, PolicySettings } from "@/modules/policy/settings";
import { SimulationInput } from "@/modules/simulation/input";
import { BUSINESSES, inputOf, SCENARIOS } from "@/modules/simulation/scenarios";
import { tools } from "@/modules/tools/catalog";
import { isUuid } from "@/shared/text";
import { LinkButton } from "@/ui/Button";
import { Card, Stats } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Icon } from "@/ui/Icon";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import { Empty } from "@/ui/State";
import { Chips, Tabs } from "@/ui/Tabs";
import { Tag } from "@/ui/Tag";
import s from "./agent.module.css";
import Autonomy from "./Autonomy";
import BrandForm from "./BrandForm";
import Health from "./Health";
import Playground from "./Playground";
import Run, { took } from "./Run";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(agent)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

type SP = { s?: string; r?: string; v?: string };
const SECTIONS = ["status", "instructions", "tools", "permissions", "activity", "health", "playground"] as const;
const TROUBLE = ["failed", "timed_out", "limit_reached", "interrupted", "uncertain"];

export default async function AgentPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [{ ws, role, user }, sp, t, r, f] = await Promise.all([requirePage(), searchParams, getText(agent), getText(records), getFormat()]);
  if (sp.s === "approvals") redirect("/approvals"); // where they were before they had a page
  const canEdit = role !== "member";
  // Its route asks the same two things: hiding the tab isn't what keeps it closed.
  const sections = SECTIONS.filter((x) => x !== "playground" || (playgroundOpen() && canEdit));
  const on = sections.find((x) => x === sp.s) ?? "status";
  const comma = f.list;

  return (
    <Page>
      <PageHead title={t.title} hint={t.hint} />
      <Tabs label={t.sectionsLabel} on={on} items={sections.map((id) => ({ id, label: t.sections[id], href: id === "status" ? "/agent" : `/agent?s=${id}` }))} />
      {observing() && on !== "playground" && <Notice tone="warning">{t.observing}</Notice>}
      {on === "status" && <Status />}
      {on === "permissions" && <Autonomy level={autonomyOf(ws)} settings={policyOf(ws) ?? PolicySettings.parse({})} canEdit={canEdit} />}
      {on === "activity" && <Activity />}
      {on === "health" && <Monitoring />}
      {on === "instructions" && <Instructions />}
      {on === "tools" && <Tools />}
      {on === "playground" && <Trial />}
    </Page>
  );

  async function Status() {
    const [stats, channels, pending] = await Promise.all([readAgentStats(ws.id, 7), listChannels(ws.id), pendingApprovals(ws)]);
    const state = !channels.some((c) => c.status === "active") ? "off" : observing() ? "observe" : autonomyOf(ws) === "semi_autonomous" ? "semi" : "suggest";
    const replies = stats.repliesOut.auto + stats.repliesOut.people;
    return (
      <>
        {!policyOf(ws) && <Notice tone="error">{t.unreadable}</Notice>}
        <Card>
          <div className={s.state}>
            <span className={cx(s.face, (state === "off" || state === "observe") && s.off)}>
              <Icon name="bot" size={28} />
            </span>
            <div className={s.stateText}>
              <b>{t.state[state]}</b>
              <p>{t.stateHint[state]}</p>
            </div>
            <LinkButton href={state === "off" ? "/accounts" : "/agent?s=permissions"}>{state === "off" ? t.connect : t.changeLevel}</LinkButton>
          </div>
        </Card>
        {pending > 0 && (
          <Notice tone="warning" action={<LinkButton size="sm" href="/approvals">{t.openApprovals}</LinkButton>}>
            {t.waiting(pending)}
          </Notice>
        )}
        <Card title={t.lastDays(stats.days)}>
          <Stats
            items={[
              { label: t.stats.runs, value: f.num(stats.runs) },
              { label: t.stats.smooth, value: f.percent(stats.successRate), note: stats.failed ? t.stats.trouble(f.num(stats.failed)) : undefined, tone: stats.successRate !== null && stats.successRate < 0.9 ? "warning" : undefined },
              { label: t.stats.time, value: f.seconds(stats.avgSeconds), note: t.stats.timeAbout },
              { label: t.stats.automation, value: f.percent(stats.automationRate), note: replies ? t.stats.of(f.num(stats.repliesOut.auto), f.num(replies)) : undefined },
              { label: t.stats.accepted, value: f.percent(stats.approvals.rate), note: stats.approvals.rejected ? t.stats.rejected(f.num(stats.approvals.rejected)) : undefined },
            ]}
          />
        </Card>
        <Card title={t.how} flush>
          {stats.endings.length ? (
            <Items>
              {stats.endings.map((e) => (
                <Item key={e.status} title={endingLabel(r, e.status)} side={<Tag tone={endingTone(e.status)}>{f.num(e.count)}</Tag>} />
              ))}
            </Items>
          ) : (
            <Empty compact icon="activity" title={t.howEmpty} />
          )}
        </Card>
      </>
    );
  }

  async function Trial() {
    const l = await getLocale();
    const both = (id: string) => {
      const x = SCENARIOS.find((y) => y.id === id)!;
      return { ar: SimulationInput.parse(inputOf(x, "ar")), en: SimulationInput.parse(inputOf(x, "en")) };
    };
    const profile = (b: (typeof BUSINESSES)[number], side: "ar" | "en") => {
      const { business, knowledge } = SimulationInput.parse(inputOf({ ...SCENARIOS[0], business: b.id, extra: undefined }, side));
      return { business, knowledge };
    };
    return (
      <Playground scope={`${user.id}:${ws.id}`}
        scenarios={SCENARIOS.map(({ id, group, business, title }) => ({ id, group, business, title: title[l], inputs: both(id) }))}
        profiles={BUSINESSES.map((b) => ({ id: b.id, type: b.type[l], inputs: { ar: profile(b, "ar"), en: profile(b, "en") } }))}
      />
    );
  }

  async function Monitoring() {
    const [stats, health] = await Promise.all([readAgentStats(ws.id, 7), readHealth(ws.id, 7)]);
    return <Health health={health} stats={stats} />;
  }

  async function Activity() {
    if (sp.r) {
      const run = isUuid(sp.r) ? await findExecution(ws.id, sp.r) : null;
      if (run) return <Run run={run} calls={await toolCallsOf(ws.id, run.id)} />;
    }
    const trouble = sp.v === "trouble";
    const runs = await listExecutions(ws.id, { limit: 60, ...(trouble ? { status: TROUBLE } : {}) });
    const names = new Map((await findConversationsById(ws.id, [...new Set(runs.map((x) => x.conversation_id))])).map((x) => [x.id, x.contact_name]));
    return (
      <>
        {sp.r && <Notice tone="warning">{t.activity.missing}</Notice>}
        <div className={s.bar}>
          <Chips
            label={t.activity.label}
            items={[
              { id: "all", label: t.activity.all, href: "/agent?s=activity", on: !trouble },
              { id: "trouble", label: t.activity.trouble, href: "/agent?s=activity&v=trouble", on: trouble },
            ]}
          />
          <small>{t.activity.kept}</small>
        </div>
        <Card flush as="div">
          {runs.length ? (
            <Items>
              {runs.map((x) => (
                <Item
                  key={x.id} href={`/agent?s=activity&r=${x.id}`} title={<bdi>{names.get(x.conversation_id) ?? "—"}</bdi>} more={`${t.activity.steps(x.steps.length)}${comma}${f.seconds(took(x))}`}
                  side={
                    <>
                      <Tag tone={endingTone(x.status)}>{endingLabel(r, x.status)}</Tag>
                      <time dateTime={x.created_at}>{f.dateTime(x.created_at)}</time>
                    </>
                  }
                />
              ))}
            </Items>
          ) : (
            <Empty icon="activity" title={trouble ? t.activity.noTrouble : t.activity.empty} />
          )}
        </Card>
      </>
    );
  }

  async function Instructions() {
    const rules = await workspaceRules(ws.id);
    return (
      <>
        <Card flush title={t.rules.title} hint={t.rules.hint} action={<LinkButton size="sm" href="/knowledge?s=rules">{t.rules.edit}</LinkButton>}>
          {rules.guidelines.length + rules.restricted.length ? (
            <Items>
              {rules.guidelines.map((g) => (
                <Item key={g.id} title={<bdi>{g.title}</bdi>} />
              ))}
              {rules.restricted.map((x) => (
                <Item key={x.id} title={<bdi>{x.title}</bdi>} side={<Tag tone="error">{t.rules.banned}</Tag>} />
              ))}
            </Items>
          ) : (
            <Empty compact icon="shield" title={t.rules.empty} />
          )}
        </Card>
        <BrandForm canEdit={canEdit} brand={brandOf(ws)} />
      </>
    );
  }

  async function Tools() {
    const all = tools.describe();
    const seen = (p: string[]) => p.includes("reply:send") || p.includes("content:moderate");
    const groups = {
      read: all.filter((x) => x.permissions.every((p) => p.endsWith(":read"))),
      inside: all.filter((x) => !seen(x.permissions) && !x.permissions.every((p) => p.endsWith(":read"))),
      outside: all.filter((x) => seen(x.permissions)),
    };
    return (
      <>
        <PageNote />
        {(["read", "inside", "outside"] as const).map((g) => (
          <Card key={g} flush title={t.tools.groups[g]} hint={t.tools.groupHint[g]}>
            <Items>
              {groups[g].map((x) => {
                const label = r.tool[x.name as keyof typeof r.tool];
                return (
                  <Item
                    key={x.name} title={label?.label ?? x.name} more={label?.what}
                    side={
                      <Tag tone={x.approval === "always" ? "error" : x.risk === "high" ? "warning" : "success"} title={x.permissions.map((p) => r.permission[p]).join(comma)}>
                        {x.approval === "always" ? t.tools.always : x.risk === "high" ? t.tools.rules : t.tools.free}
                      </Tag>
                    }
                  />
                );
              })}
            </Items>
          </Card>
        ))}
      </>
    );
  }
  function PageNote() {
    return (
      <Notice>
        {t.tools.hint} <Link href="/agent?s=permissions">{t.sections.permissions}</Link>
      </Notice>
    );
  }
}

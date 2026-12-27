import type { Metadata } from "next";
import { getFormat, getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { overview } from "@/i18n/text/overview";
import { endingLabel, endingTone, records } from "@/i18n/text/records";
import { listExecutions } from "@/lib/agent-log";
import { requirePage } from "@/lib/auth";
import { countBacklog, countBuckets, countFocus, findConversationsById, listChannels } from "@/lib/db";
import { readAgentStats } from "@/modules/analytics/agent";
import { inboxOverview } from "@/modules/analytics/overview";
import { pendingApprovals } from "@/modules/approvals/view";
import { log } from "@/shared/log";
import { LinkButton } from "@/ui/Button";
import { Card, Stats, Table } from "@/ui/Card";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import { Empty, Failed } from "@/ui/State";
import { Chips } from "@/ui/Tabs";
import { Tag } from "@/ui/Tag";
import Link from "next/link";
import s from "./overview.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(overview)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

const PERIODS = [1, 7, 30];

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const [{ ws, user }, sp, t, c, r, f] = await Promise.all([requirePage(), searchParams, getText(overview), getText(common), getText(records), getFormat()]);
  const days = PERIODS.find((p) => String(p) === sp.d) ?? 7;
  const channels = (await listChannels(ws.id)).filter((x) => x.status !== "disconnected");

  if (!channels.length) {
    return (
      <Page>
        <PageHead title={t.title} hint={t.hint} />
        <Card as="div">
          <Empty icon="link" title={t.welcomeTitle} action={<LinkButton tone="primary" href="/accounts">{t.connect}</LinkButton>}>
            {t.welcome}
          </Empty>
        </Card>
      </Page>
    );
  }

  /** A part that can't be counted says so in its place; the rest of the page still shows. */
  const quietly = <T,>(what: string, p: Promise<T>) => p.catch((err) => (log.error(`[overview] ${what} not counted:`, err), null));
  const platforms = (["facebook", "instagram"] as const).filter((p) => channels.some((x) => x.platform === p));
  const [data, backlog, approvals, focus, agent, runs, byPlatform] = await Promise.all([
    inboxOverview(ws.id, new Date(), days),
    countBacklog(ws.id),
    pendingApprovals(ws),
    countFocus(ws.id, user.id),
    quietly("agent", readAgentStats(ws.id, days)),
    quietly("runs", recent(ws.id)),
    Promise.all(platforms.map(async (platform) => ({ platform, ...(await countBuckets(ws.id, { platform })) }))),
  ]);
  const broken = channels.filter((x) => x.status === "error" || x.error);
  const most = Math.max(1, ...data.days.map((d) => d.count));
  const sorted = data.byCategory.reduce((n, x) => n + x.count, 0);
  const replies = agent ? agent.repliesOut.auto + agent.repliesOut.people : 0;
  /** With 30 bars, only every fifth day has room for its name. */
  const named = (i: number) => (days - 1 - i) % (days > 7 ? 5 : 1) === 0;
  const noon = (key: string) => `${key}T12:00:00Z`;

  return (
    <Page wide>
      <PageHead title={t.title} hint={t.hint}>
        <Chips label={t.period} items={PERIODS.map((p) => ({ id: String(p), label: t.days(p), href: p === 7 ? "/overview" : `/overview?d=${p}`, on: p === days }))} />
      </PageHead>

      {broken.length > 0 && (
        <Notice tone="error" action={<LinkButton size="sm" href="/accounts">{t.fix}</LinkButton>}>
          {t.broken(broken.map((x) => x.username ?? x.name).join(", "))}
        </Notice>
      )}
      {data.capped && <Notice tone="warning">{t.capped}</Notice>}

      <Stats
        items={[
          { label: t.numbers.total, value: f.num(data.week), note: t.numbers.totalAbout },
          { label: t.numbers.unread, value: focus ? f.num(focus.unread) : "—", note: focus ? t.numbers.unreadAbout : t.numbers.unknown },
          { label: t.numbers.approvals, value: f.num(approvals), note: t.numbers.approvalsAbout, tone: approvals ? "warning" : undefined },
          { label: t.numbers.resolved, value: f.num(data.handledForYou), note: data.week ? `${t.numbers.ofTotal(f.percent(data.handledForYou / data.week))} · ${t.numbers.resolvedAbout}` : t.numbers.resolvedAbout },
        ]}
      />

      <div className={s.columns}>
        <div>
          {days > 1 && (
            <Card title={t.chart}>
              {data.week ? (
                <ol className={s.bars}>
                  {data.days.map((d, i) => {
                    const today = i === data.days.length - 1;
                    return (
                      <li key={d.day} title={t.chartRow(f.shortDay(noon(d.day)), f.num(d.count))} aria-label={t.chartRow(f.shortDay(noon(d.day)), f.num(d.count))}>
                        <span className={s.value} aria-hidden="true">{d.count > 0 && (days <= 7 || d.count === most) ? f.num(d.count) : ""}</span>
                        <span className={s.bar} style={{ height: `${(d.count / most) * 100}%` }} />
                        <span className={s.day} aria-hidden="true">{today ? t.today : named(i) ? (days > 7 ? f.shortDay(noon(d.day)) : f.weekday(noon(d.day))) : ""}</span>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <Empty compact icon="chart-column" title={t.chartEmpty} />
              )}
            </Card>
          )}

          <Card flush title={t.activity} hint={t.activityAbout} action={<LinkButton size="sm" href="/agent?s=activity">{t.seeAll}</LinkButton>}>
            {!runs ? (
              <Failed compact title={t.activityFailed} />
            ) : runs.length ? (
              <ul className={s.log}>
                {runs.map((x) => (
                  <li key={x.id}>
                    <Link href={`/agent?s=activity&r=${x.id}`}>
                      <b><bdi>{x.name ?? c.noName}</bdi></b>
                      <Tag tone={endingTone(x.status)}>{endingLabel(r, x.status)}</Tag>
                      <time dateTime={x.at}>{f.ago(x.at)}</time>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty compact icon="activity" title={t.activityEmpty} />
            )}
          </Card>
        </div>

        <div>
          <Card flush title={t.platforms} hint={t.platformsAbout}>
            <Table
              caption={t.platforms} rows={byPlatform} rowKey={(x) => x.platform}
              columns={[
                { key: "p", head: t.platform, cell: (x) => <Link href={`/inbox?t=all&p=${x.platform}`}>{c.platform[x.platform]}</Link> },
                { key: "w", head: t.waiting, end: true, cell: (x) => f.num(x.wait) },
                { key: "a", head: t.answered, end: true, cell: (x) => f.num(x.answered) },
                { key: "all", head: t.all, end: true, cell: (x) => f.num(x.all) },
              ]}
            />
          </Card>

          <Card title={t.categories} hint={t.categoriesAbout}>
            {sorted ? (
              <ul className={s.shares}>
                {data.byCategory.slice(0, 6).map((x) => (
                  <li key={x.key}>
                    <span>{c.category[x.key] ?? x.key}</span>
                    <b>{f.num(x.count)}</b>
                    <span className={s.track} aria-hidden="true">
                      <span style={{ width: `${(x.count / sorted) * 100}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty compact icon="tag" title={t.categoriesEmpty} />
            )}
          </Card>

          <Card title={t.agent} action={<LinkButton size="sm" href="/agent">{c.open}</LinkButton>}>
            {agent ? (
              <Stats
                items={[
                  { label: t.worked, value: f.num(agent.runs) },
                  { label: t.smooth, value: f.percent(agent.successRate) },
                  { label: t.time, value: f.seconds(agent.avgSeconds) },
                  { label: t.automation, value: f.percent(agent.automationRate), note: replies ? t.automationNote(f.num(agent.repliesOut.auto), f.num(replies)) : undefined },
                ]}
              />
            ) : (
              <Failed compact title={t.agentFailed} />
            )}
          </Card>
        </div>
      </div>
      {backlog > 0 && <Notice>{t.backlog(backlog)}</Notice>}
    </Page>
  );
}

/** The last runs, with the names of the people they were about. */
async function recent(workspaceId: string) {
  const runs = await listExecutions(workspaceId, { limit: 7 });
  const names = new Map((await findConversationsById(workspaceId, [...new Set(runs.map((x) => x.conversation_id))])).map((x) => [x.id, x.contact_name]));
  return runs.map((x) => ({ id: x.id, status: x.status, at: x.created_at, name: names.get(x.conversation_id) ?? null }));
}

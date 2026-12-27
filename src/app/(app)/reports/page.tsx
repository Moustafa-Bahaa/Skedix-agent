import type { Metadata } from "next";
import { getFormat, getText } from "@/i18n/server";
import { analytics } from "@/i18n/text/analytics";
import { common } from "@/i18n/text/common";
import { requirePage } from "@/lib/auth";
import { listReports } from "@/lib/db";
import type { PostMetrics } from "@/shared/types";
import { Card, Table } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Item, Items } from "@/ui/Items";
import { Page, PageHead } from "@/ui/Page";
import { Empty } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { categoryTone } from "../_shell/tones";
import Ask from "./Ask";
import s from "./reports.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(analytics)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

const safe = (url: string | null) => (url?.startsWith("https://") ? url : null);

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const [{ ws }, sp, t, c, f] = await Promise.all([requirePage(), searchParams, getText(analytics), getText(common), getFormat()]);
  const reports = await listReports(ws.id);
  const shown = reports.find((r) => r.id === sp.r) ?? reports[0];

  return (
    <Page>
      <PageHead title={t.title} hint={t.hint} />
      <Ask />
      {!shown ? (
        <Card as="div">
          <Empty icon="chart-column" title={t.empty}>
            {t.emptyHint}
          </Empty>
        </Card>
      ) : (
        <Report />
      )}
      {reports.length > 1 && (
        <Card flush title={t.older}>
          <Items>
            {reports.map((r, i) => (
              <Item key={r.id} href={i ? `/reports?r=${r.id}` : "/reports"} title={<bdi>{r.report.headline}</bdi>} more={t.period(f.shortDay(r.period_start), f.shortDay(r.period_end))} side={i === 0 && <Tag tone="brand">{t.latest}</Tag>} />
            ))}
          </Items>
        </Card>
      )}
    </Page>
  );

  function Numbers({ p }: { p: PostMetrics }) {
    const url = safe(p.permalink);
    return (
      <span className={s.numbers}>
        <span><b>{f.num(p.likes)}</b> {t.likes}</span>
        <span><b>{f.num(p.comments)}</b> {t.comments}</span>
        {p.shares !== null && <span><b>{f.num(p.shares)}</b> {t.shares}</span>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer">{t.openPost}</a>}
      </span>
    );
  }

  function Report() {
    const { report, data } = shown;
    const posts = data.posts;
    const byCategory = Object.entries((data.commentStats?.byCategory ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
    return (
      <>
        <Card title={<bdi>{report.headline}</bdi>} hint={t.period(f.day(shown.period_start), f.day(shown.period_end))}>
          <div className={s.two}>
            {([["best", report.bestPost], ["worst", report.worstPost]] as const).map(([which, x]) => {
              if (!x) return null;
              const post = posts?.find((p) => p.id === x.id);
              return (
                <div key={which} className={cx(s.post, which === "best" && s.best)}>
                  <Tag tone={which === "best" ? "success" : "warning"} icon={which === "best" ? "trending-up" : undefined}>{t[which]}</Tag>
                  {post && <blockquote className={s.quote} dir="auto">{post.text || t.noText}</blockquote>}
                  <p dir="auto">{x.why}</p>
                  {post && <Numbers p={post} />}
                </div>
              );
            })}
          </div>
          <div className={cx(s.two, s.lists)}>
            {([[t.patterns, report.patterns], [t.next, report.nextWeek]] as const).map(
              ([title, xs]) =>
                xs.length > 0 && (
                  <section key={title}>
                    <h3>{title}</h3>
                    <ul>
                      {xs.map((x, i) => (
                        <li key={i}><bdi>{x}</bdi></li>
                      ))}
                    </ul>
                  </section>
                ),
            )}
          </div>
          <p className={s.note}>{t.written}</p>
        </Card>

        <Card flush title={t.posts} hint={posts?.length ? t.postsHint : undefined}>
          {posts?.length ? (
            <Table
              caption={t.posts} rows={posts} rowKey={(p) => p.id}
              columns={[
                {
                  key: "p", head: t.post,
                  cell: (p) => {
                    const words = <span className={s.title}><bdi>{p.text || t.noText}</bdi></span>;
                    const url = safe(p.permalink);
                    return url ? <a href={url} target="_blank" rel="noopener noreferrer">{words}</a> : words;
                  },
                },
                { key: "w", head: t.platform, cell: (p) => <Tag tone={p.platform}>{c.platform[p.platform]}</Tag> },
                { key: "l", head: t.likes, end: true, cell: (p) => f.num(p.likes) },
                { key: "c", head: t.comments, end: true, cell: (p) => f.num(p.comments) },
                { key: "s", head: t.shares, end: true, cell: (p) => (p.shares === null ? "—" : f.num(p.shares)) },
              ]}
            />
          ) : (
            <Empty compact icon="chart-column" title={posts ? t.noPosts : t.notKept} />
          )}
        </Card>

        {byCategory.length > 0 && (
          <Card title={t.conversations} hint={t.conversationsHint}>
            <div className={s.cats}>
              {byCategory.map(([k, n]) => (
                <Tag key={k} tone={categoryTone(k)}>
                  {c.category[k] ?? c.category.other} {f.num(n)}
                </Tag>
              ))}
            </div>
          </Card>
        )}
      </>
    );
  }
}

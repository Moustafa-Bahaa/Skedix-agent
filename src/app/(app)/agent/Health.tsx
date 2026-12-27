import { getFormat, getText } from "@/i18n/server";
import { agent } from "@/i18n/text/agent";
import { records, stepLabel } from "@/i18n/text/records";
import type { AgentStats } from "@/modules/analytics/agent";
import type { Health as Report } from "@/modules/analytics/health";
import { Card, Stats, Table } from "@/ui/Card";
import { Notice } from "@/ui/Notice";
import { Empty } from "@/ui/State";
import s from "./agent.module.css";

/** Whether the machinery is well, in numbers from its own records. */
export default async function Health({ health: h, stats }: { health: Report; stats: AgentStats }) {
  const [t, r, f] = await Promise.all([getText(agent), getText(records), getFormat()]);
  const { llm, tools, queue, events } = h;
  const w = t.health;
  return (
    <>
      {queue && queue.state !== "ok" && <Notice tone="error">{w.queueProblem(queue.state, f.num(queue.lateMinutes))}</Notice>}
      <Card title={t.title} hint={t.lastDays(h.days)}>
        <Stats
          items={[
            { label: t.stats.smooth, value: f.percent(stats.successRate), note: w.from(f.num(stats.runs)), tone: stats.successRate !== null && stats.successRate < 0.9 ? "warning" : undefined },
            { label: t.stats.failed, value: f.num(stats.failed), tone: stats.failed ? "error" : undefined },
            { label: t.stats.time, value: f.seconds(stats.avgSeconds) },
          ]}
        />
      </Card>
      <Card title={w.model} hint={t.lastDays(h.days)}>
        {!llm ? (
          <Empty compact icon="activity" title={w.notRecorded} />
        ) : !llm.calls ? (
          <Empty compact icon="activity" title={w.noCalls} />
        ) : (
          <>
            <Stats
              items={[
                { label: w.requests, value: f.num(llm.calls), note: llm.failed + llm.refused ? w.failed(f.num(llm.failed + llm.refused)) : undefined, tone: llm.failed + llm.refused > llm.calls * 0.1 ? "warning" : undefined },
                { label: w.usual, value: f.quick(llm.median) },
                { label: w.slowest, value: f.quick(llm.p95), tone: (llm.p95 ?? 0) > 60 ? "warning" : undefined },
                { label: t.activity.tokens, value: f.num(llm.input + llm.output) },
                { label: w.cost, value: llm.cost === null ? "—" : llm.cost > 0 && llm.cost < 0.01 ? w.lessThan(f.money(0.01, "USD")) : f.money(Math.round(llm.cost * 100) / 100, "USD"), note: llm.unpriced ? w.unpriced(f.num(llm.unpriced)) : undefined },
              ]}
            />
            <Table
              caption={w.model} rows={llm.byPurpose} rowKey={(p) => p.purpose}
              columns={[
                { key: "p", head: w.purpose, cell: (p) => r.purpose[p.purpose as keyof typeof r.purpose] ?? p.purpose },
                { key: "c", head: w.requests, end: true, cell: (p) => f.num(p.calls) },
                { key: "m", head: w.usual, end: true, cell: (p) => f.quick(p.median) },
                { key: "t", head: t.activity.tokens, end: true, cell: (p) => f.num(p.tokens) },
              ]}
            />
            <p className={s.hint}>{w.costHint}</p>
          </>
        )}
      </Card>
      <Card title={w.work}>
        <Stats
          items={[
            ...(tools ? [{ label: w.toolsFailed, value: f.num(tools.failed), note: w.from(f.num(tools.total)), tone: (tools.rate ?? 0) > 0.05 ? ("warning" as const) : undefined }] : []),
            ...(queue
              ? [
                  { label: w.queued, value: w.queue[queue.state], note: queue.waiting ? w.waiting(f.num(queue.waiting)) : undefined, tone: queue.state !== "ok" ? ("error" as const) : undefined },
                  { label: w.jobsFailed, value: f.num(queue.failed), tone: queue.failed ? ("error" as const) : undefined },
                ]
              : []),
            ...(events ? [{ label: w.events, value: f.num(events.failed), note: events.rejected ? w.unreadable(f.num(events.rejected)) : undefined, tone: events.failed ? ("error" as const) : undefined }] : []),
          ]}
        />
        {Boolean(tools?.byTool.length) && (
          <Table caption={w.toolsFailed} rows={tools!.byTool} rowKey={(x) => x.tool} columns={[{ key: "t", head: w.tool, cell: (x) => stepLabel(r, x.tool) }, { key: "n", head: w.times, end: true, cell: (x) => f.num(x.failed) }]} />
        )}
      </Card>
    </>
  );
}

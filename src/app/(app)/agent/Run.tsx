import type { Locale } from "@/i18n";
import { getFormat, getLocale, getText } from "@/i18n/server";
import { agent } from "@/i18n/text/agent";
import { endingLabel, endingTone, records, stepLabel } from "@/i18n/text/records";
import { explain } from "@/modules/policy/explain";
import type { ExecutionRow, ToolCallRow } from "@/shared/types";
import { LinkButton } from "@/ui/Button";
import { Card, Stats } from "@/ui/Card";
import { Tag } from "@/ui/Tag";
import s from "./agent.module.css";

export const took = (r: ExecutionRow) => (r.finished_at ? (Date.parse(r.finished_at) - Date.parse(r.created_at)) / 1000 : null);

/** Everything on record about one run. The steps never hold what people wrote: that is in the conversation. */
export default async function Run({ run, calls }: { run: ExecutionRow; calls: ToolCallRow[] }) {
  const [t, r, f, locale]: [(typeof agent)["ar"], (typeof records)["ar"], Awaited<ReturnType<typeof getFormat>>, Locale] = await Promise.all([getText(agent), getText(records), getFormat(), getLocale()]);
  return (
    <>
      <div className={s.bar}>
        <LinkButton size="sm" icon="chevron-left" href="/agent?s=activity">
          {t.activity.back}
        </LinkButton>
        <LinkButton size="sm" icon="message-square" href={`/inbox?t=all&c=${run.conversation_id}`}>
          {t.activity.conversation}
        </LinkButton>
      </div>
      <Card title={<Tag tone={endingTone(run.status)}>{endingLabel(r, run.status)}</Tag>} action={<span className={s.hint}>{f.dateTime(run.created_at)}</span>}>
        {run.reason && <p>{explain(run.reason, locale)}</p>}
        <Stats
          items={[
            { label: t.activity.time, value: f.seconds(took(run)) },
            { label: t.activity.stepsLabel, value: f.num(run.steps.length) },
            { label: t.activity.calls, value: f.num(run.model_calls) },
            { label: t.activity.tokens, value: f.num(run.input_tokens + run.output_tokens) },
          ]}
        />
        {run.error && (
          <details>
            <summary>{t.activity.technical}</summary>
            <p className={s.tech}>{run.error.slice(0, 400)}</p>
          </details>
        )}
      </Card>
      {run.steps.length > 0 && (
        <Card flush title={t.activity.trace}>
          <ol className={s.trace}>
            {run.steps.map((x) => {
              const more = [x.detail, x.model, x.tokens && `${x.tokens} tokens`, calls.find((c) => c.tool === x.name)?.error_code].filter(Boolean).join(" · ");
              return (
                <li key={x.n} className={x.status === "failed" ? s.bad : x.status === "denied" ? s.held : undefined}>
                  <span className={s.step}>
                    <b>{stepLabel(r, x.name)}</b>
                    {x.status === "denied" && <Tag tone="warning">{t.activity.denied}</Tag>}
                    {x.status === "failed" && <Tag tone="error">{t.activity.failed}</Tag>}
                    {x.ms !== undefined && <small>{f.quick(x.ms / 1000)}</small>}
                  </span>
                  {more && <span className={s.tech}>{more}</span>}
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      <p className={s.tech}>Run {run.id}</p>
    </>
  );
}

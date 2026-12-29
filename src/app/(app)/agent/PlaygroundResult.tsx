"use client";

import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { playground } from "@/i18n/text/playground";
import { records, stepLabel } from "@/i18n/text/records";
import type { AgentAction } from "@/modules/agent/decision";
import { explain } from "@/modules/policy/explain";
import type { Simulation } from "@/modules/simulation/run";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Icon, type IconName } from "@/ui/Icon";
import { Notice } from "@/ui/Notice";
import { Empty, Failed } from "@/ui/State";
import { Tag, type Tone } from "@/ui/Tag";
import s from "./playground.module.css";

const ICON: Record<AgentAction, IconName> = { draft_reply: "pen-line", ask_clarification: "circle-help", request_approval: "badge-check", escalate: "user", ignore: "ban", recommend_moderation: "eye-off" };
const RISK: Record<"low" | "medium" | "high", Tone> = { low: "success", medium: "warning", high: "error" };

/** One simulated run, from the decision down to its steps. */
export default function Result({ result: r }: { result: Simulation }) {
  const t = useText(playground);
  const c = useText(common);
  const names = useText(records);
  const locale = useLocale();
  const f = useFormat();
  const w = t.result;
  const took = (ms: number | undefined) => ((ms ?? 0) < 1 ? w.under : w.ms(f.num(Math.round(ms ?? 0))));
  const { decision: d, understanding: u, reply } = r;

  const timing = (
    <Card title={w.steps}>
      <dl className={s.facts}>
        <Fact label={w.duration}>{took(r.run.ms)}</Fact>
        <Fact label={w.provider}>{w.mock}</Fact>
        <Fact label={w.tokens}>{w.noTokens}</Fact>
      </dl>
      <ol className={s.steps}>
        {r.steps.map((x, n) => (
          <li key={n}>
            <Icon name={x.status === "failed" ? "circle-x" : "check"} size={16} />
            <span>{stepLabel(names, x.name)}</span>
            <small>{took(x.ms)}</small>
          </li>
        ))}
      </ol>
    </Card>
  );

  if (r.status === "failed" || !d || !u)
    return (
      <>
        <Card as="div">
          <Failed title={r.failure ? t.failure[r.failure] : w.failed}>{w.failedHint}</Failed>
        </Card>
        {timing}
      </>
    );

  return (
    <>
      <Card title={w.decision} action={<Tag tone="info">{t.simulation}</Tag>}>
        <div className={s.flow}>
          <div>
            <small>{w.proposed}</small>
            <span>
              <Icon name={ICON[d.proposed]} />
              <b>{t.action[d.proposed]}</b>
            </span>
          </div>
          <Icon name="arrow-right" size={20} />
          <div className={s.allowed}>
            <small>{w.permitted}</small>
            <span>
              <Icon name={ICON[d.permitted]} />
              <b>{t.action[d.permitted]}</b>
            </span>
          </div>
        </div>
        <p>{t.means[d.permitted]}</p>
        <dl className={s.facts}>
          <Fact label={w.why} wide>
            {explain(d.reason, locale)}
          </Fact>
          <Fact label={w.risk}>
            <Tag tone={RISK[d.risk.level]}>{c.risk[d.risk.level]}</Tag>
          </Fact>
          <Fact label={w.approval}>
            <Tag tone={d.approval.required ? "warning" : "neutral"}>{d.approval.required ? w.needed : w.notNeeded}</Tag>
            {d.approval.by && <small>{d.approval.by === "admin" ? w.byAdmin : w.byMember}</small>}
          </Fact>
        </dl>
        {d.proposed !== d.permitted && (
          <p className={s.overruled}>
            <Icon name="shield" size={16} />
            {w.overruled}
          </p>
        )}
      </Card>

      <Card title={w.reply} action={reply && <Tag icon="ban">{w.notSent}</Tag>}>
        {reply ? (
          <>
            <blockquote className={cx(s.reply, !reply.grounded && s.doubted)} dir="auto">
              {reply.text}
            </blockquote>
            {reply.grounded ? (
              <>
                <div className={s.tags}>
                  <Tag>{t.kind[reply.kind]}</Tag>
                  {reply.kind === "answer" && d.sources.length > 0 && <Tag tone="info">{w.grounded}</Tag>}
                </div>
                {reply.kind === "answer" && d.sources.length > 0 && <p className={s.quiet}>{w.groundedHint}</p>}
              </>
            ) : (
              <Notice tone="error">
                <b>{w.review}.</b> {w.ungrounded}
              </Notice>
            )}
          </>
        ) : (
          <Empty compact icon="message-square" title={w.noReply}>
            {w.noReplyHint}
          </Empty>
        )}
      </Card>

      <Card title={w.understanding}>
        <dl className={s.facts}>
          <Fact label={w.primary}>
            <Tag tone="brand">{t.intent[u.intent ?? "unclear"]}</Tag>
          </Fact>
          <Fact label={w.secondary}>{u.secondaryIntents?.length ? u.secondaryIntents.map((i) => <Tag key={i}>{t.intent[i]}</Tag>) : w.none}</Fact>
          <Fact label={w.languageLabel}>{t.language[u.language ?? "other"]}</Fact>
          <Fact label={w.sentimentLabel}>{t.sentiment[u.sentiment ?? "neutral"]}</Fact>
          <Fact label={w.urgencyLabel}>{t.urgency[u.urgency ?? "normal"]}</Fact>
          <Fact label={w.category}>{c.category[u.category]}</Fact>
          <Fact label={w.flags}>
            {u.risks?.length
              ? u.risks.map((x) => (
                  <Tag key={x} tone="error">
                    {t.flag[x]}
                  </Tag>
                ))
              : w.none}
          </Fact>
          <Fact label={w.confidence}>
            <meter className={s.meter} min={0} max={1} value={u.confidence} aria-label={w.confidence} />
            {f.percent(u.confidence)}
          </Fact>
        </dl>
        <p className={s.quiet}>{w.confidenceHint}</p>
      </Card>

      <Card title={w.evidence}>
        <dl className={s.facts}>
          <Fact label={w.sources} wide>
            {d.sources.length
              ? d.sources.map((x) => (
                  <Tag key={x.id} icon="book-open">
                    <bdi>{x.title}</bdi>
                  </Tag>
                ))
              : w.noSources}
          </Fact>
          <Fact label={w.fromPerson}>
            {d.missing.fromPerson.length
              ? d.missing.fromPerson.map((x) => (
                  <Tag key={x} tone="warning">
                    {t.detail[x]}
                  </Tag>
                ))
              : w.none}
          </Fact>
          <Fact label={w.fromOwner}>
            {d.missing.fromOwner.length
              ? d.missing.fromOwner.map((x) => (
                  <Tag key={x} tone="warning">
                    {t.gap[x]}
                  </Tag>
                ))
              : w.none}
          </Fact>
          <Fact label={w.context} wide>
            {[w.earlier(r.context.earlier), r.context.deleted > 0 && w.deletedOut(r.context.deleted)].filter(Boolean).join(f.list)}
          </Fact>
        </dl>
        {d.rules.length > 1 && (
          <details className={s.more}>
            <summary>{w.rules}</summary>
            <ul>
              {d.rules.map((x) => (
                <li key={x.rule}>{explain(x.reason, locale)}</li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      {timing}
    </>
  );
}

const Fact = ({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) => (
  <div className={wide ? s.wide : undefined}>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

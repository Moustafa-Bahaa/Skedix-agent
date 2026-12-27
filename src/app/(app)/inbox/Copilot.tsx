"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { advice } from "@/i18n/text/advice";
import { common } from "@/i18n/text/common";
import { inbox } from "@/i18n/text/inbox";
import type { Act } from "@/modules/conversations/advice";
import type { AssistResult } from "@/modules/copilot/assist";
import type { Panel } from "@/modules/copilot/panel";
import { explain } from "@/modules/policy/explain";
import { Button, LinkButton } from "@/ui/Button";
import { Notice } from "@/ui/Notice";
import { Tag } from "@/ui/Tag";
import { categoryTone, riskTone } from "../_shell/tones";
import type { Do } from "./Conversation";
import s from "./inbox.module.css";
import type { ThreadProps } from "./Thread";

interface Props {
  panel: Panel;
  conv: ThreadProps["conv"];
  me: string;
  busy: string | null;
  run: Do;
  /** Goes to the reply box, with these words in it when there are any. */
  onUse: (text?: string) => void;
  onClose: () => void;
  askHide: () => void;
}

/** Steps that are done elsewhere. */
const ELSEWHERE: Partial<Record<Act, string>> = { reconnect: "/accounts", answer_faq: "/agent?s=instructions" };

/** What the assistant makes of the conversation. It suggests; a person sends, from the reply box. */
export default function Copilot({ panel, conv, me, busy, run, onUse, onClose, askHide }: Props) {
  const all = useText(inbox);
  const t = all.copilot;
  const c = useText(common);
  const words = useText(advice);
  const locale = useLocale();
  const f = useFormat();
  const [help, setHelp] = useState<AssistResult | null>(null);
  const [failed, setFailed] = useState(false);
  const { classification: k, approval, customer } = panel;
  const waiting = approval?.status === "pending";

  async function ask() {
    setFailed(false);
    const r = await run<AssistResult>("assist", { action: "assist" });
    if (r) setHelp(r);
    else setFailed(true);
  }

  function step(a: Act) {
    if (a === "send") onUse();
    else if (a === "hide") askHide();
    else if (a === "assign_me") void run("assign", { action: "assign", to: me });
    else if (a === "settle") void run("check", { action: "settle", how: "check" });
    else if (a === "redraft" || a === "spam" || a === "done") void run(a, { action: a });
  }

  return (
    <>
      <header className={s.copilotHead}>
        <h2>{t.title}</h2>
        <Button tone="quiet" size="sm" icon="x" iconOnly className={s.closer} onClick={onClose}>
          {c.close}
        </Button>
      </header>
      <div className={s.copilotBody}>
        {panel.escalation && <Notice tone="warning">{words.urgent[panel.escalation]}</Notice>}

        {!conv.moved && panel.advice.length > 0 && (
          <section>
            <h3>{t.next}</h3>
            <ul className={s.steps}>
              {panel.advice.map((a) => (
                <li key={a.act}>
                  <span>{words.why[a.why]}</span>
                  {ELSEWHERE[a.act] ? (
                    <LinkButton size="sm" href={ELSEWHERE[a.act]!}>
                      {t.act[a.act]}
                    </LinkButton>
                  ) : (
                    <Button size="sm" tone={a.act === "hide" ? "danger" : "default"} disabled={busy !== null} onClick={() => step(a.act)}>
                      {t.act[a.act]}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h3>{t.summary}</h3>
          {help ? (
            <>
              <p dir="auto">{help.summary}</p>
              <p className={s.muted}>
                {t.wants} <bdi>{help.wants}</bdi>
              </p>
              <ul className={s.options}>
                {help.replies.map((r, i) => (
                  <li key={i}>
                    <small dir="auto">{r.label}</small>
                    <p dir="auto">{r.text}</p>
                    {r.doubt && <Tag tone="warning" icon="triangle-alert">{t.check(explain(r.doubt, locale))}</Tag>}
                    <Button size="sm" icon="corner-up-left" disabled={!conv.canSend || conv.moved} onClick={() => onUse(r.text)}>
                      {t.use}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className={s.muted}>{conv.moved ? all.note.moved : t.summaryHint}</p>
          )}
          {failed && <Notice tone="error">{t.failed}</Notice>}
          {!conv.moved && <Button size="sm" icon="sparkles" tone={help ? "quiet" : "default"} busy={busy === "assist"} disabled={busy !== null} onClick={ask}>
            {busy === "assist" ? t.asking : help ? t.again : t.ask}
          </Button>}
        </section>

        <section>
          <h3>{t.reading}</h3>
          {k ? (
            <dl className={s.facts}>
              <div>
                <dt>{t.intent}</dt>
                <dd>{conv.category ? <Tag tone={categoryTone(conv.category)}>{c.category[conv.category] ?? conv.category}</Tag> : "—"}</dd>
              </div>
              <div>
                <dt>{t.tone}</dt>
                <dd>{t.tones[k.isHostile ? "hostile" : (k.sentiment ?? "unknown")]}</dd>
              </div>
              <div>
                <dt>{t.sure}</dt>
                <dd>{f.percent(k.confidence)}</dd>
              </div>
              {k.mentionsMoneyOrPromise && (
                <div>
                  <dt>{t.careful}</dt>
                  <dd>{t.money}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className={s.muted}>{t.notRead}</p>
          )}
        </section>

        {approval && (waiting || approval.status === "execution_failed") && (
          <section>
            <h3>{waiting ? t.whyWaiting : t.lastTry}</h3>
            <p>{explain(waiting ? approval.reason : (approval.error ?? approval.reason), locale)}</p>
            {waiting && (
              <>
                <div className={s.tags}>
                  <Tag tone={riskTone(approval.risk)}>{c.risk[approval.risk]}</Tag>
                  {approval.risk_reasons.map((r) => (
                    <Tag key={r}>{explain(r, locale)}</Tag>
                  ))}
                </div>
                <p className={s.muted}>{t.until(f.dateTime(approval.expires_at))}</p>
              </>
            )}
          </section>
        )}

        <section>
          <h3>{t.sources}</h3>
          {panel.sources.length ? (
            <ul className={s.sources}>
              {panel.sources.map((x) => (
                <li key={`${x.kind}-${x.id}`}>
                  <details>
                    <summary>
                      <Tag>{t.kind[x.kind] ?? x.kind}</Tag>
                      <bdi>{x.kind === "note" ? t.ownNote : x.title}</bdi>
                      {x.used && <Tag tone="success" icon="check">{t.used}</Tag>}
                    </summary>
                    <p dir="auto">{x.text ?? t.noText}</p>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.muted}>
              {t.noSources} <Link href="/knowledge">{t.addSource}</Link>
            </p>
          )}
        </section>

        {customer && (
          <section>
            <h3>{t.person}</h3>
            <p>{customer.conversations > 1 ? t.times(customer.conversations, customer.firstSeen && f.shortDay(customer.firstSeen)) : t.first}</p>
            {customer.conversations > 1 && (
              <div className={s.tags}>
                {Object.entries(customer.categories).map(([id, n]) => (
                  <Tag key={id} tone={categoryTone(id)}>
                    {c.category[id] ?? id} {f.num(n)}
                  </Tag>
                ))}
              </div>
            )}
            {customer.earlier.length > 0 && (
              <ul className={s.earlier}>
                {customer.earlier.map((e, i) => (
                  <li key={i}>
                    <small>{f.shortDay(e.at)}</small> <bdi>{e.last ?? t.noText2}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}

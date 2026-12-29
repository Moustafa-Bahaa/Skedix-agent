"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFormat, useText } from "@/i18n/client";
import { knowledge } from "@/i18n/text/knowledge";
import { playground } from "@/i18n/text/playground";
import type { Inspection, Verdict } from "@/modules/knowledge/inspect";
import type { SimFact } from "@/modules/simulation/input";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Input, Textarea } from "@/ui/Field";
import { Icon, type IconName } from "@/ui/Icon";
import { Notice } from "@/ui/Notice";
import { Empty, Skeleton } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import { handOver } from "../agent/trial";
import Details from "./Details";
import { TONE } from "./Facts";
import s from "./knowledge.module.css";

interface Answer { result: Inspection; trial: SimFact[] | null }
const LOOK: Record<Verdict, [icon: IconName, tone: string]> = { ready: ["circle-check", s.ready], clarify: ["circle-help", s.clarify], review: ["user", s.review], unknown: ["triangle-alert", s.unknown] };
const place = (x: { id: string; kind: string }) => (x.kind === "faq" ? "/agent?s=instructions" : `/knowledge?s=${x.kind === "document" ? "documents" : "facts"}&item=${x.id}`);

/** What the assistant would find for a question. It asks our own search (/api/knowledge/test), and no model. */
export default function Tester({ scope }: { /** Whose knowledge this is: the person and the workspace. */ scope: string }) {
  const t = useText(knowledge);
  const names = useText(playground);
  const f = useFormat();
  const router = useRouter();
  const { act, busy, err } = useAct();
  const [question, setQuestion] = useState("");
  const [before, setBefore] = useState("");
  const [answer, setAnswer] = useState<(Answer & { of: string }) | null>(null);
  const w = t.tester;
  const now = JSON.stringify([question.trim(), before.trim()]);

  async function run(asked: string) {
    if (!asked.trim()) return;
    const made = await act<Answer>("run", "/api/knowledge/test", { question: asked, ...(before.trim() ? { before: [before] } : {}) }, { still: true });
    if (made) setAnswer({ ...made, of: JSON.stringify([asked.trim(), before.trim()]) });
  }
  function tryIt(trial: SimFact[]) {
    if (handOver({ message: question.trim(), knowledge: trial, history: before.trim() ? [{ from: "person", text: before.trim(), deleted: false }] : [] }, scope)) router.push("/agent?s=playground");
  }

  const r = answer?.result;
  const list = (facts: Inspection["facts"]) => (
    <ol className={s.parts}>
      {facts.map((x) => (
        <li key={`${x.id}-${x.part}`}>
          <Link href={place(x)}><bdi>{x.title}</bdi></Link>
          <Details fact={x} />
          <span className={s.meta}>
            <span>{t.meta.by[x.source.type]}</span>
            {x.source.ref && <span className={s.source}><bdi>{x.source.ref}</bdi></span>}
            {x.part !== null && <span>{t.meta.part(f.num(x.part + 1))}</span>}
            {x.version !== null && x.kind !== "faq" && <span>{t.meta.version(f.num(x.version))}</span>}
            {x.confirmedAt && <span>{t.meta.confirmed(f.ago(x.confirmedAt))}</span>}
            {x.shares.length > 0 && <span>{w.shares}: <bdi>{x.shares.join(f.list)}</bdi></span>}
          </span>
        </li>
      ))}
    </ol>
  );
  return (
    <div className={s.board}>
      <Card as="form" onSubmit={(e) => (e.preventDefault(), void run(question))}>
        <Textarea label={w.question} rows={2} required maxLength={500} placeholder={w.placeholder} value={question} onChange={(e) => setQuestion(e.target.value)} />
        <div className={s.kinds} role="group" aria-label={w.tryOne}>
          {w.examples.map((x) => (
            <button key={x} type="button" disabled={busy !== null} onClick={() => (setQuestion(x), void run(x))}>
              {x}
            </button>
          ))}
        </div>
        <Input label={w.before} dir="auto" maxLength={500} placeholder={w.beforePlaceholder} value={before} onChange={(e) => setBefore(e.target.value)} />
        {err && <Notice tone="error">{err}</Notice>}
        <Button type="submit" tone="primary" icon="search" busy={busy !== null} disabled={!question.trim()}>
          {busy ? w.running : w.run}
        </Button>
      </Card>

      <div className={s.result} aria-live="polite" aria-busy={busy !== null}>
        {busy ? (
          <Card as="div">
            <Skeleton lines={6} label={w.running} />
          </Card>
        ) : !answer || !r ? (
          <Card as="div">
            <Empty icon="search" title={w.empty}>
              {w.emptyHint}
            </Empty>
          </Card>
        ) : (
          <>
            {answer.of !== now && <Notice tone="warning">{w.old}</Notice>}
            <section className={cx(s.verdict, LOOK[r.verdict][1])}>
              <Icon name={LOOK[r.verdict][0]} size={22} />
              <div>
                <h2>{t.verdict[r.verdict]}</h2>
                {r.reasons.map((x) => (
                  <p key={x}>{t.reason[x]}</p>
                ))}
                {r.restricted && <p><bdi>{r.restricted}</bdi></p>}
                <p className={s.about}>
                  {w.about}: {r.intents.length ? r.intents.map((i) => names.intent[i]).join(f.list) : w.aboutNone}
                </p>
              </div>
            </section>

            {(r.meant.length > 0 || r.among.length > 0) && (
              <Card title={r.meant.length ? w.meant : w.askWhich}>
                {r.meant.map((m) => (
                  <dl key={m.id} className={s.meant}>
                    <div className={s.wide}>
                      <dt><bdi>{m.title}</bdi></dt>
                      {m.alias && <dd>{w.alias(m.alias)}</dd>}
                    </div>
                    {m.variant && (
                      <div>
                        <dt>{w.variant}</dt>
                        <dd><bdi>{m.variant}</bdi></dd>
                      </div>
                    )}
                    {(m.price || !r.ask) && (
                      <div>
                        <dt>{w.price}</dt>
                        <dd><bdi>{m.price ?? w.unknown}</bdi></dd>
                      </div>
                    )}
                    {m.structured && (m.availability || !r.ask) && (
                      <div>
                        <dt>{w.stock}</dt>
                        <dd>{t.stock[m.availability ?? "unknown"]}</dd>
                      </div>
                    )}
                  </dl>
                ))}
                {r.among.length > 0 && (
                  <p className={s.links}>
                    {r.meant.length > 0 && <small>{w.askWhich}</small>}
                    {r.among.map((x) => (
                      <Tag key={x}><bdi>{x}</bdi></Tag>
                    ))}
                  </p>
                )}
              </Card>
            )}

            {r.missing.length > 0 && (
              <Card title={w.missing}>
                <p className={s.links}>
                  {r.missing.map((x) => (
                    <Tag key={x} tone="warning">{names.gap[x]}</Tag>
                  ))}
                </p>
              </Card>
            )}
            {r.conflicts.length > 0 && (
              <Card title={w.conflicts}>
                {r.conflicts.map((x, i) => (
                  <p key={i} className={s.links}>
                    <small>{t.disagree[x.about]}</small>
                    {[x.a, x.b].map((y, n) => (
                      <span key={y.id}>
                        {n > 0 && <small>{t.overview.versus}</small>}
                        <Link href={place({ id: y.id, kind: "item" })}><bdi>{y.title}</bdi> <small dir="auto">{x.about === "stock" ? t.stock[y.says as keyof typeof t.stock] : y.says}</small></Link>
                      </span>
                    ))}
                  </p>
                ))}
              </Card>
            )}
            {r.conditions.length > 0 && (
              <Card title={w.conditions}>
                {r.conditions.map((x) => (
                  <div key={x.id} className={s.condition}>
                    <b><bdi>{x.title}</bdi></b>
                    <ul>
                      {x.days !== null && <li>{w.within(t.sum.days(x.days))}</li>}
                      {x.appliesTo && <li>{w.only(x.appliesTo)}</li>}
                      {x.conditions.map((y) => <li key={y}><bdi>{y}</bdi></li>)}
                      {x.exceptions.length > 0 && <li>{w.exceptions}: <bdi>{x.exceptions.join(f.list)}</bdi></li>}
                    </ul>
                  </div>
                ))}
              </Card>
            )}

            <Card title={w.facts} hint={w.factsHint}>
              {r.facts.some((x) => x.supports) ? list(r.facts.filter((x) => x.supports)) : <p className={s.quiet}>{w.factsNone}</p>}
            </Card>
            {r.facts.some((x) => !x.supports) && (
              <Card title={w.others} hint={w.othersHint}>
                {list(r.facts.filter((x) => !x.supports))}
              </Card>
            )}
            {r.unused.length > 0 && (
              <Card title={w.unused}>
                <p className={s.links}>
                  {r.unused.map((x) => (
                    <span key={x.id}>
                      <Link href={place(x)}><bdi>{x.title}</bdi></Link>
                      <Tag tone={TONE[x.state]}>{t.state[x.state]}</Tag>
                    </span>
                  ))}
                </p>
              </Card>
            )}
            {answer.trial && answer.of === now && (
              <div className={s.file}>
                <Button size="sm" icon="sparkles" onClick={() => tryIt(answer.trial!)}>
                  {w.playground}
                </Button>
                <small>{w.playgroundHint}</small>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

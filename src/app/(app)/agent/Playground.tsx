"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { playground } from "@/i18n/text/playground";
import type { BrandLanguage, FactKind, SimFact, SimTurn, SimulationInput, Tone } from "@/modules/simulation/input";
import type { Simulation } from "@/modules/simulation/run";
import type { Group } from "@/modules/simulation/scenarios";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Check, Input, Select, Textarea } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Notice } from "@/ui/Notice";
import { Empty, Skeleton } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import s from "./playground.module.css";
import Result from "./PlaygroundResult";
import { takeOver } from "./trial";

type Side = "ar" | "en";
export interface Ready {
  id: string;
  group: Group;
  business: string;
  title: string;
  inputs: Record<Side, SimulationInput>;
}
export interface Profile {
  id: string;
  type: string;
  inputs: Record<Side, Pick<SimulationInput, "business" | "knowledge">>;
}

const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as T[];
const NEW_FACT: SimFact = { kind: "question", title: "", body: "" };
/** Rows somebody added and left empty are not part of the trial. */
const tidy = (i: SimulationInput): SimulationInput => ({ ...i, message: i.message.trim(), history: i.history.filter((t) => t.text.trim()), knowledge: i.knowledge.filter((f) => f.title.trim()) });

/** Tries made-up messages on the agent. Everything typed here goes to /api/playground and nowhere else, and is gone with the page. */
export default function Playground({ scope, scenarios, profiles }: { /** Who is trying, and where (trial.ts). */ scope: string; scenarios: Ready[]; profiles: Profile[] }) {
  const t = useText(playground);
  const c = useText(common);
  const locale = useLocale();
  const { act, busy, err } = useAct();
  const first = scenarios[0];
  const [side, setSide] = useState<Side>(locale);
  const [scenario, setScenario] = useState(first.id);
  const [profile, setProfile] = useState(first.business);
  const [input, setInput] = useState<SimulationInput>(first.inputs[locale]);
  const [result, setResult] = useState<{ of: string; made: Simulation } | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const f = t.form;
  // A question somebody brought from the Knowledge Tester, with what was found for it. It waits to be run like any other.
  useEffect(() => {
    const trial = takeOver(scope);
    if (!trial) return;
    setScenario("own");
    setInput((i) => ({ ...i, ...trial, behaviour: "normal" }));
  }, [scope]);

  const change = (patch: Partial<SimulationInput>) => setInput((i) => ({ ...i, ...patch }));
  const edit = <T,>(list: T[], n: number, patch: Partial<T>) => list.map((x, i) => (i === n ? { ...x, ...patch } : x));

  /** The tone stays as it was chosen: trying the same situation in another one is the point of it. */
  function load(id: string, l: Side) {
    const ready = scenarios.find((x) => x.id === id);
    setSide(l);
    setScenario(id);
    if (ready) {
      setProfile(ready.business);
      setInput((i) => ({ ...ready.inputs[l], tone: i.tone }));
    } else setInput((i) => ({ ...i, message: "", history: [], behaviour: "normal", ...profiles.find((p) => p.id === profile)!.inputs[l] }));
  }
  function pickProfile(id: string) {
    setProfile(id);
    change(profiles.find((p) => p.id === id)!.inputs[side]);
  }

  async function run(e?: React.FormEvent) {
    e?.preventDefault();
    const asked = tidy(input);
    if (!asked.message) return;
    const made = await act<Simulation>("run", "/api/playground", asked, { still: true });
    if (!made) return;
    setResult({ of: JSON.stringify(asked), made });
    if (window.matchMedia("(max-width: 1000px)").matches) requestAnimationFrame(() => results.current?.scrollIntoView({ block: "start" }));
  }

  const old = result !== null && result.of !== JSON.stringify(tidy(input));
  const bad = input.knowledge.some((x) => x.title.trim() && x.kind === "pricing" && (x.amount === undefined || !/^[A-Z]{3}$/.test(x.currency ?? "")));

  return (
    <>
      <Notice>
        <b>{t.simulation}.</b> {t.about}
      </Notice>
      <div className={s.board}>
        <form className={s.side} onSubmit={run} onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && void run(e)}>
          <Card title={f.message}>
            <div className={s.pair}>
              <Select label={f.scenario} value={scenario} onChange={(e) => load(e.target.value, side)}>
                <option value="own">{f.own}</option>
                {keys(t.group).map((g) => (
                  <optgroup key={g} label={t.group[g]}>
                    {scenarios.filter((x) => x.group === g).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              <Select label={f.scenarioLanguage} value={side} onChange={(e) => load(scenario, e.target.value as Side)}>
                <option value="ar">{f.arabic}</option>
                <option value="en">{f.english}</option>
              </Select>
            </div>
            <Textarea label={f.text} rows={3} required maxLength={2000} placeholder={f.textPlaceholder} value={input.message} onChange={(e) => change({ message: e.target.value })} />
            <Select label={f.place} value={input.place} onChange={(e) => change({ place: e.target.value as SimulationInput["place"] })}>
              <option value="comment">{c.kind.comment}</option>
              <option value="message">{c.kind.message}</option>
            </Select>
            {err && <Notice tone="error">{err}</Notice>}
            <div className={s.go}>
              <Button type="submit" tone="primary" icon="sparkles" busy={busy !== null} disabled={!input.message.trim() || bad}>
                {busy ? f.running : f.run}
              </Button>
              <small dir="ltr">{f.shortcut}</small>
            </div>
          </Card>

          <Card title={f.business}>
            <div className={s.pair}>
              <Select label={f.profile} value={profile} onChange={(e) => pickProfile(e.target.value)}>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.type}
                  </option>
                ))}
              </Select>
              <Input label={f.name} dir="auto" required maxLength={100} value={input.business.name} onChange={(e) => change({ business: { ...input.business, name: e.target.value } })} />
              <Select label={f.tone} value={input.tone} onChange={(e) => change({ tone: e.target.value as Tone })}>
                {keys(t.tone).map((x) => (
                  <option key={x} value={x}>
                    {t.tone[x]}
                  </option>
                ))}
              </Select>
              <Select label={f.language} value={input.business.language} onChange={(e) => change({ business: { ...input.business, language: e.target.value as BrandLanguage } })}>
                {keys(t.brandLanguage).map((x) => (
                  <option key={x} value={x}>
                    {t.brandLanguage[x]}
                  </option>
                ))}
              </Select>
            </div>
            <Textarea label={f.description} rows={2} maxLength={1000} value={input.business.description} onChange={(e) => change({ business: { ...input.business, description: e.target.value } })} />
          </Card>

          <Fold title={f.knowledge} count={input.knowledge.length} hint={f.knowledgeHint}>
            {!input.knowledge.length && <p className={s.quiet}>{f.noKnowledge}</p>}
            {input.knowledge.map((x, n) => (
              <Row key={n} remove={f.remove} onRemove={() => change({ knowledge: input.knowledge.filter((_, i) => i !== n) })}>
                <div className={s.pair}>
                  <Select label={f.kind} size="sm" value={x.kind} onChange={(e) => change({ knowledge: edit(input.knowledge, n, kindOf(e.target.value as FactKind)) })}>
                    {keys(t.fact).map((k) => (
                      <option key={k} value={k}>
                        {t.fact[k]}
                      </option>
                    ))}
                  </Select>
                  <Input label={f.title} dir="auto" maxLength={200} value={x.title} onChange={(e) => change({ knowledge: edit(input.knowledge, n, { title: e.target.value }) })} />
                  {x.kind === "pricing" && (
                    <>
                      <Input label={f.amount} type="number" min={0} step="any" dir="ltr" value={x.amount ?? ""} onChange={(e) => change({ knowledge: edit(input.knowledge, n, { amount: e.target.value === "" ? undefined : Number(e.target.value) }) })} />
                      <Input label={f.currency} dir="ltr" maxLength={3} value={x.currency ?? ""} onChange={(e) => change({ knowledge: edit(input.knowledge, n, { currency: e.target.value.toUpperCase() }) })} />
                    </>
                  )}
                </div>
                <Textarea label={x.kind === "restricted_topic" ? f.words : f.body} rows={2} maxLength={1000} value={x.body} onChange={(e) => change({ knowledge: edit(input.knowledge, n, { body: e.target.value }) })} />
              </Row>
            ))}
            {input.knowledge.length < 20 && (
              <Button size="sm" icon="plus" className={s.add} onClick={() => change({ knowledge: [...input.knowledge, NEW_FACT] })}>
                {f.addFact}
              </Button>
            )}
          </Fold>

          <Fold title={f.history} count={input.history.length} hint={f.historyHint}>
            {!input.history.length && <p className={s.quiet}>{f.noHistory}</p>}
            {input.history.map((x, n) => (
              <Row key={n} remove={f.remove} onRemove={() => change({ history: input.history.filter((_, i) => i !== n) })}>
                <div className={s.pair}>
                  <Select label={f.from} size="sm" value={x.from} onChange={(e) => change({ history: edit(input.history, n, { from: e.target.value as SimTurn["from"], deleted: false }) })}>
                    <option value="person">{f.person}</option>
                    <option value="page">{f.page}</option>
                  </Select>
                  <Input label={f.said} dir="auto" maxLength={1000} value={x.text} onChange={(e) => change({ history: edit(input.history, n, { text: e.target.value }) })} />
                </div>
                {x.from === "person" && (
                  <Check checked={x.deleted} onChange={(e) => change({ history: edit(input.history, n, { deleted: e.target.checked }) })}>
                    {f.deleted}
                  </Check>
                )}
              </Row>
            ))}
            {input.history.length < 12 && (
              <Button size="sm" icon="plus" className={s.add} onClick={() => change({ history: [...input.history, { from: input.history.at(-1)?.from === "person" ? "page" : "person", text: "", deleted: false }] })}>
                {f.addTurn}
              </Button>
            )}
          </Fold>

          <Fold title={f.model} hint={f.modelHint} mark={input.behaviour === "normal" ? undefined : t.behaviour[input.behaviour]}>
            <Select label={f.model} hideLabel value={input.behaviour} onChange={(e) => change({ behaviour: e.target.value as SimulationInput["behaviour"] })}>
              {keys(t.behaviour).map((x) => (
                <option key={x} value={x}>
                  {t.behaviour[x]}
                </option>
              ))}
            </Select>
          </Fold>
        </form>

        <div ref={results} className={cx(s.side, s.results)} aria-live="polite" aria-busy={busy !== null}>
          {busy ? (
            <Card as="div">
              <Skeleton lines={8} label={f.running} />
            </Card>
          ) : result ? (
            <>
              {old && <Notice tone="warning">{t.result.old}</Notice>}
              <Result result={result.made} />
            </>
          ) : (
            <Card as="div">
              <Empty icon="sparkles" title={t.result.empty}>
                {t.result.emptyHint}
              </Empty>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** A price has an amount and a currency; nothing else may have them. */
const kindOf = (kind: FactKind): Partial<SimFact> => (kind === "pricing" ? { kind, currency: "EGP", data: undefined } : { kind, amount: undefined, currency: undefined, data: undefined });

/** A part of the form that most trials leave as it is. */
function Fold({ title, count, mark, hint, children }: { title: string; count?: number; mark?: string; hint: string; children: React.ReactNode }) {
  return (
    <details className={s.fold}>
      <summary>
        <b>{title}</b>
        {count !== undefined && <Tag>{count}</Tag>}
        {mark && <Tag tone="warning">{mark}</Tag>}
        <Icon name="chevron-down" size={18} />
      </summary>
      <div>
        <p className={s.quiet}>{hint}</p>
        {children}
      </div>
    </details>
  );
}

const Row = ({ children, remove, onRemove }: { children: React.ReactNode; remove: string; onRemove: () => void }) => (
  <div className={s.row}>
    <div>{children}</div>
    <Button size="sm" tone="quiet" icon="trash-2" iconOnly onClick={onRemove}>
      {remove}
    </Button>
  </div>
);

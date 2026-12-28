"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { content } from "@/i18n/text/content";
import type { CaptionDraft } from "@/lib/ai/caption";
import type { WeeklyPlan } from "@/lib/ai/weekly-plan";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Input, Select, Textarea } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import { Empty, Skeleton } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useToast } from "@/ui/Toast";
import { useAct } from "@/ui/useAct";
import s from "./studio.module.css";

const FORMATS = ["reel", "post", "carousel"] as const;
type Format = (typeof FORMATS)[number];

/** Both halves stay mounted, so going to one doesn't lose what the other wrote: it can't be read back later. */
export default function Studio() {
  const t = useText(content);
  const c = useText(common);
  const say = useToast();
  const captions = useAct();
  const planner = useAct();
  const [on, setOn] = useState<"captions" | "plan">("captions");
  const [ask, setAsk] = useState<{ topic: string; details: string; format: Format }>({ topic: "", details: "", format: "reel" });
  const [options, setOptions] = useState<CaptionDraft[] | null>(null);
  const [ideas, setIdeas] = useState("");
  const [plan, setPlan] = useState<WeeklyPlan | null>(null);

  async function write(e: React.FormEvent) {
    e.preventDefault();
    const r = await captions.act<{ variants: CaptionDraft[] }>("write", "/api/captions", { topic: ask.topic.trim(), details: ask.details.trim() || undefined, format: ask.format, variants: 2 }, { still: true });
    if (r) setOptions(r.variants);
  }
  async function makePlan(e: React.FormEvent) {
    e.preventDefault();
    const r = await planner.act<WeeklyPlan>("plan", "/api/plan", { ideas: ideas.trim() || undefined }, { still: true });
    if (r) setPlan(r);
  }
  /** The arrows go between the two, as in any row of tabs. */
  function turn(e: React.KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const other = on === "captions" ? "plan" : "captions";
    setOn(other);
    document.getElementById(`tab-${other}`)?.focus();
  }
  const copy = (words: string) => navigator.clipboard.writeText(words).then(() => say("success", t.copied), () => say("error", t.copyFailed));

  return (
    <>
      <div className={s.tabs} role="tablist" aria-label={t.tabsLabel} onKeyDown={turn}>
        {(["captions", "plan"] as const).map((x) => (
          <button key={x} type="button" role="tab" id={`tab-${x}`} aria-selected={on === x} tabIndex={on === x ? 0 : -1} aria-controls={`panel-${x}`} className={cx(on === x && s.on)} onClick={() => setOn(x)}>
            {t.tabs[x]}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="panel-captions" aria-labelledby="tab-captions" hidden={on !== "captions"} className={s.half}>
        <Card as="form" onSubmit={write}>
          <div className={s.ask}>
            <Input label={t.topic} required minLength={3} maxLength={500} dir="auto" placeholder={t.topicPlaceholder} value={ask.topic} onChange={(e) => setAsk({ ...ask, topic: e.target.value })} />
            <Select label={t.format} value={ask.format} onChange={(e) => setAsk({ ...ask, format: e.target.value as Format })}>
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {t.formats[f]}
                </option>
              ))}
            </Select>
          </div>
          <Textarea label={t.details} maxLength={2000} value={ask.details} onChange={(e) => setAsk({ ...ask, details: e.target.value })} />
          {captions.err && <Notice tone="error">{captions.err}</Notice>}
          <div>
            <Button type="submit" tone="primary" icon="sparkles" busy={captions.busy !== null} disabled={ask.topic.trim().length < 3}>
              {captions.busy ? t.writing : t.write}
            </Button>
          </div>
        </Card>
        {captions.busy ? (
          <Card as="div">
            <Skeleton lines={7} label={t.writing} />
          </Card>
        ) : options ? (
          <>
            <div className={s.options}>
              {options.map((o, i) => (
                <Card key={i} title={t.option(i + 1)}>
                  <p className={s.hook} dir="auto">{o.hook}</p>
                  {(["facebook", "instagram"] as const).map((p) => (
                    <div key={p} className={s.version}>
                      <div>
                        <Tag tone={p}>{c.platform[p]}</Tag>
                        <Button size="sm" icon="copy" onClick={() => copy(o[p])}>
                          {t.copy}
                        </Button>
                      </div>
                      <p dir="auto">{o[p]}</p>
                    </div>
                  ))}
                  <Notice tone="warning">
                    <b>{t.review}:</b> <bdi>{o.notes}</bdi>
                  </Notice>
                </Card>
              ))}
            </div>
            <p className={s.keep}>{t.keep}</p>
          </>
        ) : (
          <Card as="div">
            <Empty icon="pen-line" title={t.captionsEmpty.title}>
              {t.captionsEmpty.hint}
            </Empty>
          </Card>
        )}
      </div>

      <div role="tabpanel" id="panel-plan" aria-labelledby="tab-plan" hidden={on !== "plan"} className={s.half}>
        <Card as="form" onSubmit={makePlan}>
          <Textarea label={t.ideas} hint={t.ideasHint} maxLength={2000} value={ideas} onChange={(e) => setIdeas(e.target.value)} />
          {planner.err && <Notice tone="error">{planner.err}</Notice>}
          <div>
            <Button type="submit" tone="primary" icon="calendar" busy={planner.busy !== null}>
              {planner.busy ? t.planning : t.plan}
            </Button>
          </div>
        </Card>
        {planner.busy ? (
          <Card as="div">
            <Skeleton lines={7} label={t.planning} />
          </Card>
        ) : plan ? (
          <Card flush title={t.tabs.plan} hint={<bdi>{plan.summary}</bdi>}>
            <ol className={s.plan}>
              {plan.items.map((x, i) => (
                <li key={i}>
                  <div className={s.when}>
                    <b>{t.day[x.day]}</b>
                    <span dir="ltr">{x.time}</span>
                  </div>
                  <div className={s.what}>
                    <b><bdi>{x.topic}</bdi></b>
                    <p>
                      {t.opening} <bdi>{x.hook}</bdi>
                    </p>
                    <p>
                      {t.why} <bdi>{x.why}</bdi>
                    </p>
                    <div className={s.tags}>
                      <Tag tone={x.platform === "both" ? "neutral" : x.platform}>{x.platform === "both" ? t.both : c.platform[x.platform]}</Tag>
                      <Tag>{t.formats[x.format]}</Tag>
                    </div>
                  </div>
                  <Button
                    size="sm" icon="pen-line"
                    onClick={() => {
                      setAsk({ topic: x.topic.slice(0, 500), details: x.hook.slice(0, 2000), format: x.format });
                      setOn("captions");
                      window.scrollTo({ top: 0 });
                    }}
                  >
                    {t.use}
                  </Button>
                </li>
              ))}
            </ol>
          </Card>
        ) : (
          <Card as="div">
            <Empty icon="calendar" title={t.planEmpty.title}>
              {t.planEmpty.hint}
            </Empty>
          </Card>
        )}
        {plan && !planner.busy && <p className={s.keep}>{t.keep}</p>}
      </div>
    </>
  );
}

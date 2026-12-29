"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { knowledge } from "@/i18n/text/knowledge";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Check, Input, Select, Textarea } from "@/ui/Field";
import { Fields } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { useAct } from "@/ui/useAct";
import { isPolicy, POLICIES, problemsIn, STOCKS, toInput, type Bad, type Form, type Row, type Stock, type Values } from "./form";
import s from "./knowledge.module.css";

const CURRENCIES = ["EGP", "USD", "SAR", "AED", "KWD", "EUR"];

/** One form for everything someone can write down: what it asks depends on what it is for. */
export default function FactForm({ start, onDone }: { start: Values; onDone: () => void }) {
  const t = useText(knowledge);
  const c = useText(common);
  const { act, busy, err } = useAct();
  const [v, setV] = useState(start);
  const [bad, setBad] = useState<Bad[]>([]);
  const set = (patch: Partial<Values>) => (setBad([]), setV((x) => ({ ...x, ...patch })));
  const why = (field: Bad["field"]) => { const b = bad.find((x) => x.field === field); return b ? t.bad[b.why] : null; };
  const f = v.form;
  const rule = f === "guideline" || f === "restricted_topic";
  const [what, label, example] = rule ? [...t.rule[f], ""] : [t.template[f], ...t.naming[f]];
  const product = f === "product" || f === "service";
  const conditional = product || isPolicy(f);

  async function save(draft: boolean) {
    const problems = problemsIn(v, draft);
    setBad(problems);
    if (problems.length) return;
    const item = toInput(v, draft);
    const o = { done: c.saved };
    if (await (v.id ? act(draft ? "draft" : "save", `/api/knowledge/${v.id}`, { version: v.version, item }, { ...o, method: "PUT" }) : act(draft ? "draft" : "save", "/api/knowledge", item, o))) onDone();
  }
  /** The browser checks the required boxes for both buttons. */
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "draft");
  }
  const row = (i: number, patch: Partial<Row>) => set({ rows: v.rows.map((r, at) => (at === i ? { ...r, ...patch } : r)) });
  const stockOptions = STOCKS.map((x) => (
    <option key={x} value={x}>
      {t.stock[x]}
    </option>
  ));
  const currency = (
    <Select label={t.currency} value={v.currency} onChange={(e) => set({ currency: e.target.value })}>
      {[...new Set([v.currency, ...CURRENCIES])].map((x) => (
        <option key={x}>{x}</option>
      ))}
    </Select>
  );
  const count = (label: string, key: "min" | "max", required = false) => <Input label={label} type="number" min={0} max={3650} step={1} required={required} value={v[key]} error={key === "max" ? why("days") : null} onChange={(e) => set({ [key]: e.target.value })} />;

  return (
    <Dialog
      open title={v.id ? t.editing(what) : t.adding(what)} closeLabel={c.close} onClose={() => busy === null && onDone()}
      footer={
        <>
          <Button type="submit" form="fact" value="save" tone="primary" busy={busy === "save"} disabled={busy !== null}>
            {busy === "save" ? c.saving : rule ? c.save : v.state === "draft" ? t.approve : t.save}
          </Button>
          {!rule && (
            <Button type="submit" form="fact" value="draft" busy={busy === "draft"} disabled={busy !== null}>
              {t.saveDraft}
            </Button>
          )}
          <Button tone="quiet" disabled={busy !== null} onClick={onDone}>
            {c.cancel}
          </Button>
        </>
      }
    >
      <form id="fact" onSubmit={submit} className={s.form}>
        {err && <Notice tone="error">{err}</Notice>}
        {f === "refund" && <Notice>{t.refundNote}</Notice>}
        {isPolicy(f) && (
          <Select label={t.topic} value={f} onChange={(e) => set({ form: e.target.value as Form })}>
            {[...POLICIES, "policy" as const].map((x) => (
              <option key={x} value={x}>
                {t.template[x]}
              </option>
            ))}
          </Select>
        )}
        <Input label={label} required maxLength={200} dir="auto" autoFocus placeholder={example} value={v.title} onChange={(e) => set({ title: e.target.value })} />

        {product && (
          <>
            <Input label={t.aliases} hint={t.aliasesHint} dir="auto" placeholder={t.aliasesPlaceholder} value={v.aliases} onChange={(e) => set({ aliases: e.target.value })} />
            <Check as="switch" checked={v.many} onChange={(e) => set({ many: e.target.checked, rows: e.target.checked && !v.rows.length ? [{ name: "", amount: "", stock: "unknown" }] : v.rows })}>
              {t.many}
            </Check>
          </>
        )}
        {(product || f === "pricing") && (
          <div className={s.price3}>
            <Input label={v.many ? t.priced.all : t.amount} type="number" min={0} max={1e9} step="any" required={f === "pricing"} error={why("price")} value={v.amount} onChange={(e) => set({ amount: e.target.value })} />
            {currency}
            <Input label={t.per} maxLength={50} dir="auto" placeholder={t.perPlaceholder} value={v.per} onChange={(e) => set({ per: e.target.value })} />
            {product && <small className={s.wide}>{v.many ? t.priced.hint : t.stockHint}</small>}
          </div>
        )}
        {product && !v.many && (
          <Select label={t.stockLabel} value={v.stock} onChange={(e) => set({ stock: e.target.value as Stock })}>
            {stockOptions}
          </Select>
        )}
        {product && v.many && (
          <fieldset className={s.options}>
            <legend>{t.options.title}</legend>
            <small>{t.options.hint}</small>
            {v.rows.map((r, i) => (
              <div key={i} className={s.option}>
                <Input label={t.options.name} dir="auto" maxLength={100} required placeholder={t.options.example} value={r.name} onChange={(e) => row(i, { name: e.target.value })} />
                <Input label={t.options.price} type="number" min={0} max={1e9} step="any" value={r.amount} onChange={(e) => row(i, { amount: e.target.value })} />
                <Select label={t.options.stock} value={r.stock} onChange={(e) => row(i, { stock: e.target.value as Stock })}>
                  {stockOptions}
                </Select>
                <Button size="sm" tone="quiet" icon="trash-2" iconOnly onClick={() => set({ rows: v.rows.filter((_, at) => at !== i), many: v.rows.length > 1 })}>
                  {t.options.remove(r.name || t.options.name)}
                </Button>
              </div>
            ))}
            {why("rows") && <Notice tone="error">{why("rows")}</Notice>}
            {v.rows.length < 30 && (
              <Button size="sm" icon="plus" onClick={() => set({ rows: [...v.rows, { name: "", amount: "", stock: "unknown" }] })}>
                {t.options.add}
              </Button>
            )}
          </fieldset>
        )}

        {f === "shipping" && (
          <>
            <Input label={t.shipping.areas} hint={t.shipping.areasHint} dir="auto" placeholder={t.shipping.areasExample} value={v.areas} onChange={(e) => set({ areas: e.target.value })} />
            <div className={s.pair}>
              {count(t.shipping.min, "min")}
              {count(t.shipping.max, "max", Boolean(v.min.trim()))}
            </div>
            <div className={s.price3}>
              <Input label={t.shipping.fee} type="number" min={0} max={1e9} step="any" error={why("fee")} value={v.fee} onChange={(e) => set({ fee: e.target.value })} />
              {currency}
              <Input label={t.shipping.free} type="number" min={0} max={1e9} step="any" value={v.free} onChange={(e) => set({ free: e.target.value })} />
              <small className={s.wide}>{t.shipping.feeHint}</small>
            </div>
          </>
        )}
        {(f === "return" || f === "exchange" || f === "refund") && count(t.within, "max")}
        {f === "payment" && <Input label={t.methods} hint={t.wordsHint.split(".")[0]} dir="auto" placeholder={t.methodsExample} value={v.methods} onChange={(e) => set({ methods: e.target.value })} />}
        {f === "offer" && (
          <div className={s.pair}>
            <Input label={t.until} type="date" min={v.from || undefined} value={v.until} onChange={(e) => set({ until: e.target.value })} />
            <Input label={t.code} dir="ltr" maxLength={50} value={v.code} onChange={(e) => set({ code: e.target.value })} />
          </div>
        )}
        {isPolicy(f) && f !== "policy" && <Textarea label={t.conditions} hint={t.conditionsHint} rows={3} value={v.conditions} onChange={(e) => set({ conditions: e.target.value })} />}

        {f === "restricted_topic" ? (
          <Input label={t.words} hint={t.wordsHint} required dir="auto" placeholder={t.wordsPlaceholder} value={v.words} onChange={(e) => set({ words: e.target.value })} />
        ) : (
          <Textarea label={f === "faq" || f === "business" ? t.answer : t.details} rows={f === "faq" || f === "business" ? 4 : 3} maxLength={2000} required={f === "faq" || f === "business"} error={why("body")} value={v.body} onChange={(e) => set({ body: e.target.value })} />
        )}
        {(f === "faq" || f === "business") && <Textarea label={t.also} hint={t.alsoHint} rows={2} value={v.also} onChange={(e) => set({ also: e.target.value })} />}

        <details open={Boolean(v.from || v.source || (v.until && f !== "offer") || v.exceptions || v.appliesTo || v.sku || v.url || (product && v.conditions) || why("from"))}>
          <summary>{conditional ? t.more : t.when}</summary>
          <div className={s.form}>
            {isPolicy(f) && f !== "policy" && (
              <>
                {f !== "payment" && f !== "shipping" && <Textarea label={t.exceptions} hint={t.exceptionsHint} rows={2} value={v.exceptions} onChange={(e) => set({ exceptions: e.target.value })} />}
                <Input label={t.appliesTo} hint={t.appliesToHint} dir="auto" maxLength={200} placeholder={t.appliesToExample} value={v.appliesTo} onChange={(e) => set({ appliesTo: e.target.value })} />
              </>
            )}
            {product && <Textarea label={t.conditions} hint={t.conditionsHint} rows={2} value={v.conditions} onChange={(e) => set({ conditions: e.target.value })} />}
            <Fields>
              {product && (
                <>
                  <Input label={t.sku} dir="ltr" maxLength={60} value={v.sku} onChange={(e) => set({ sku: e.target.value })} />
                  <Input label={t.link} type="url" dir="ltr" maxLength={500} placeholder="https://" value={v.url} onChange={(e) => set({ url: e.target.value })} />
                </>
              )}
              <Input label={t.from} type="date" error={why("from")} value={v.from} onChange={(e) => set({ from: e.target.value })} />
              {f !== "offer" && <Input label={t.until} type="date" min={v.from || undefined} value={v.until} onChange={(e) => set({ until: e.target.value })} />}
              <Input label={t.source} maxLength={500} dir="auto" value={v.source} onChange={(e) => set({ source: e.target.value })} />
            </Fields>
          </div>
        </details>
      </form>
    </Dialog>
  );
}

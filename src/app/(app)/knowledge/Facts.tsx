"use client";

import { useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { knowledge } from "@/i18n/text/knowledge";
import type { listKnowledge } from "@/modules/knowledge/manage";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Confirm, Dialog } from "@/ui/Dialog";
import { Check, Input, Select, Textarea } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Fields, Item, Items } from "@/ui/Items";
import { Menu } from "@/ui/Menu";
import { Notice } from "@/ui/Notice";
import { Empty } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import s from "./knowledge.module.css";

type Entry = Awaited<ReturnType<typeof listKnowledge>>[number];
type Data = { amount?: number; currency?: string; per?: string; url?: string; available?: boolean; words?: string[] };

/** A date box gives a day; the person means their own day, start or end of it. */
export const toIso = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? "23:59:59" : "00:00:00"}`).toISOString() : null);
export const toDay = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-CA").format(new Date(iso)) : "");
const list = (x: string) => x.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean);

const blank = (kind: string) => ({ id: null as string | null, version: 0, kind, title: "", body: "", source: "", from: "", until: "", amount: "", currency: "EGP", per: "", url: "", available: true, words: "" });
type Form = ReturnType<typeof blank>;

function formOf(k: Entry): Form {
  const d = k.data as Data;
  return {
    id: k.id, version: k.version, kind: k.kind, title: k.title, body: k.body, source: k.source_ref ?? "", from: toDay(k.valid_from), until: toDay(k.valid_until), amount: d.amount?.toString() ?? "",
    currency: d.currency ?? "EGP", per: d.per ?? "", url: d.url ?? "", available: d.available !== false, words: d.words?.join("، ") ?? "",
  };
}

/** What /api/knowledge takes (KnowledgeInput). */
function toInput(f: Form) {
  const data =
    f.kind === "pricing" ? { amount: Number(f.amount), currency: f.currency.trim().toUpperCase(), ...(f.per.trim() ? { per: f.per.trim() } : {}) }
    : f.kind === "product" ? { available: f.available, ...(f.url.trim() ? { url: f.url.trim() } : {}) }
    : f.kind === "restricted_topic" ? { words: list(f.words) }
    : null;
  return { kind: f.kind, title: f.title, body: f.body, sourceRef: f.source.trim() || null, validFrom: toIso(f.from, false), validUntil: toIso(f.until, true), ...(data ? { data } : {}) };
}

/** Facts or rules: a list to look through, and one form for adding and editing. */
export default function Facts({ items, rules, canEdit }: { items: Entry[]; rules: boolean; canEdit: boolean }) {
  const kinds = rules ? ["guideline", "restricted_topic"] : ["product", "pricing", "question", "policy"];
  const t = useText(knowledge);
  const c = useText(common);
  const f = useFormat();
  const comma = useLocale() === "ar" ? "، " : ", ";
  const { act, busy, err, setErr } = useAct();
  const [form, setForm] = useState<Form | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [asking, setAsking] = useState<Entry | null>(null);
  const set = (patch: Partial<Form>) => setForm((x) => x && { ...x, ...patch });
  const open = (x: Form) => (setErr(null), setForm(x));
  const word = find.trim().toLowerCase();
  const shown = items.filter((k) => (!kind || k.kind === kind) && (!word || `${k.title} ${k.body}`.toLowerCase().includes(word)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const ok = form.id
      ? await act("save", `/api/knowledge/${form.id}`, { version: form.version, item: toInput(form) }, { method: "PUT", done: c.saved })
      : await act("save", "/api/knowledge", toInput(form), { done: c.saved });
    if (ok) setForm(null);
  }
  async function remove() {
    await act("delete", `/api/knowledge/${asking!.id}`, null, { method: "DELETE", done: t.deleted, toastError: true });
    setAsking(null);
  }

  return (
    <>
      <div className={s.tools}>
        {items.length > 0 && (
          <label className={s.search}>
            <Icon name="search" size={17} />
            <input type="search" value={find} dir="auto" placeholder={t.search} aria-label={t.search} onChange={(e) => setFind(e.target.value)} />
          </label>
        )}
        {canEdit && (
          <Menu
            label={t.add} items={kinds.map((k) => ({ id: k, label: t.kind[k], onSelect: () => open(blank(k)) }))}
            trigger={
              <span className={s.add}>
                <Icon name="plus" size={18} />
                {t.add}
              </span>
            }
          />
        )}
      </div>
      <div className={s.kinds} role="group" aria-label={t.filter}>
        {[null, ...kinds].map((k) => (
          <button key={k ?? "all"} type="button" className={cx(kind === k && s.on)} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k ? t.kinds[k] : c.all} <b>{f.num(k ? items.filter((x) => x.kind === k).length : items.length)}</b>
          </button>
        ))}
      </div>

      <Card flush as="div">
        {shown.length ? (
          <Items>
            {shown.map((k) => {
              const d = k.data as Data;
              return (
                <Item
                  key={k.id} title={<bdi>{k.title}</bdi>}
                  more={
                    <>
                      <span className={s.clamp}><bdi>{k.kind === "restricted_topic" ? d.words?.join(comma) : k.body}</bdi></span>
                      {k.state === "needs_confirming" && <span>{t.confirmHint}</span>}
                    </>
                  }
                  side={
                    <>
                      {k.kind === "pricing" && (
                        <b className={s.price}>
                          {f.money(d.amount ?? 0, d.currency ?? "EGP")}
                          {d.per && <> / <bdi>{d.per}</bdi></>}
                        </b>
                      )}
                      {d.available === false && <Tag tone="warning">{t.unavailable}</Tag>}
                      {k.state !== "active" && <Tag tone={k.state === "expired" ? "error" : "warning"}>{t.state[k.state]}</Tag>}
                      <Tag>{t.kind[k.kind]}</Tag>
                      {canEdit && (
                        <>
                          <Button size="sm" tone="quiet" icon="pencil" iconOnly disabled={busy !== null} onClick={() => open(formOf(k))}>
                            {`${c.edit}: ${k.title}`}
                          </Button>
                          <Button size="sm" tone="quiet" icon="trash-2" iconOnly disabled={busy !== null} onClick={() => setAsking(k)}>
                            {`${c.delete}: ${k.title}`}
                          </Button>
                        </>
                      )}
                    </>
                  }
                />
              );
            })}
          </Items>
        ) : items.length ? (
          <Empty compact icon="search" title={word ? t.empty.search : t.empty.kind} />
        ) : (
          <Empty icon="book-open" title={t.empty[rules ? "rules" : "facts"].title}>
            {t.empty[rules ? "rules" : "facts"].hint}
          </Empty>
        )}
      </Card>

      <Dialog
        open={form !== null} title={form ? (form.id ? t.editing(t.kind[form.kind]) : t.adding(t.kind[form.kind])) : ""} closeLabel={c.close} onClose={() => busy === null && setForm(null)}
        footer={
          <>
            <Button type="submit" form="fact" tone="primary" busy={busy === "save"}>
              {busy === "save" ? c.saving : c.save}
            </Button>
            <Button tone="quiet" disabled={busy !== null} onClick={() => setForm(null)}>
              {c.cancel}
            </Button>
          </>
        }
      >
        {form && (
          <form id="fact" onSubmit={save} className={s.form}>
            {err && <Notice tone="error">{err}</Notice>}
            <Input label={(t.name as Record<string, string>)[form.kind] ?? t.name.other} required maxLength={200} dir="auto" autoFocus value={form.title} onChange={(e) => set({ title: e.target.value })} />
            {form.kind === "pricing" && (
              <div className={s.price3}>
                <Input label={t.amount} type="number" min={0} step="any" required value={form.amount} onChange={(e) => set({ amount: e.target.value })} />
                <Select label={t.currency} value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {[...new Set([form.currency, "EGP", "USD", "SAR", "AED", "KWD", "EUR"])].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </Select>
                <Input label={t.per} maxLength={50} dir="auto" placeholder={t.perPlaceholder} value={form.per} onChange={(e) => set({ per: e.target.value })} />
              </div>
            )}
            {form.kind === "restricted_topic" ? (
              <Input label={t.words} hint={t.wordsHint} required dir="auto" placeholder={t.wordsPlaceholder} value={form.words} onChange={(e) => set({ words: e.target.value })} />
            ) : (
              <Textarea label={form.kind === "question" ? t.answer : t.details} rows={4} maxLength={2000} required={form.kind === "question" || form.kind === "policy"} value={form.body} onChange={(e) => set({ body: e.target.value })} />
            )}
            {form.kind === "product" && (
              <>
                <Input label={t.link} type="url" dir="ltr" maxLength={500} placeholder="https://" value={form.url} onChange={(e) => set({ url: e.target.value })} />
                <Check as="switch" checked={form.available} onChange={(e) => set({ available: e.target.checked })}>
                  {t.available}
                </Check>
              </>
            )}
            <details open={Boolean(form.from || form.until || form.source)}>
              <summary>{t.when}</summary>
              <Fields>
                <Input label={t.from} type="date" value={form.from} onChange={(e) => set({ from: e.target.value })} />
                <Input label={t.until} type="date" min={form.from || undefined} value={form.until} onChange={(e) => set({ until: e.target.value })} />
                <Input label={t.source} maxLength={500} dir="auto" value={form.source} onChange={(e) => set({ source: e.target.value })} />
              </Fields>
            </details>
          </form>
        )}
      </Dialog>
      <Confirm open={asking !== null} title={t.deleteTitle(asking?.title ?? "")} confirm={c.delete} cancel={c.cancel} busy={busy === "delete"} onConfirm={remove} onCancel={() => setAsking(null)}>
        {t.deleteHint}
      </Confirm>
    </>
  );
}

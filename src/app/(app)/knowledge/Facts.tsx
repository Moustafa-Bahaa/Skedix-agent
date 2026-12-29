"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFormat, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { knowledge } from "@/i18n/text/knowledge";
import type { Section } from "@/modules/knowledge/health";
import type { PolicyData, ProductData, State } from "@/modules/knowledge/item";
import type { Review } from "@/modules/knowledge/manage";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { cx } from "@/ui/cx";
import { Confirm } from "@/ui/Dialog";
import { Select } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Item, Items } from "@/ui/Items";
import { Menu, type MenuItem } from "@/ui/Menu";
import { Empty } from "@/ui/State";
import { Tag, type Tone } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import FactForm from "./FactForm";
import { blank, TEMPLATES, valuesOf, type Entry, type Form, type Values } from "./form";
import s from "./knowledge.module.css";

const RULES: Form[] = ["guideline", "restricted_topic"];
const SECTIONS: Section[] = ["product", "service", "pricing", "business", "faq", "shipping", "payment", "returns", "refund", "offers"];
/** What there is to do about an item, by where it stands. */
const REVIEWS: Record<State, Review[]> = { active: ["archive"], draft: ["approve", "archive"], scheduled: ["archive"], expired: ["archive"], needs_confirming: ["confirm", "archive"], archived: ["restore"] };
export const TONE: Record<State, Tone> = { active: "success", draft: "info", scheduled: "neutral", expired: "error", needs_confirming: "warning", archived: "neutral" };

/** What an item says, in one line. */
export function useSummary() {
  const t = useText(knowledge);
  const f = useFormat();
  return (k: Entry): string => {
    const has = (...x: (string | false | undefined)[]) => x.filter(Boolean).join(" · ");
    if (k.kind === "restricted_topic") return (k.data as { words: string[] }).words.join(f.list);
    if (k.kind === "product" || k.kind === "pricing") {
      const d = k.data as ProductData;
      const amounts = d.variants?.flatMap((v) => (v.amount === undefined ? [] : [v.amount])) ?? [];
      const money = (x: number) => f.money(x, d.currency ?? "EGP");
      const [low, high] = [Math.min(...amounts), Math.max(...amounts)];
      const price = d.amount !== undefined ? `${money(d.amount)}${d.per ? ` / ${d.per}` : ""}` : amounts.length ? (low === high ? money(low) : t.sum.range(money(low), money(high))) : "";
      const stock = d.availability ?? (d.available === false ? "unavailable" : undefined);
      return has(price, Boolean(d.variants?.length) && t.sum.options(d.variants!.length), stock && t.stock[stock], k.body);
    }
    if (k.kind === "policy") {
      const d = k.data as PolicyData;
      const days = d.days && (d.days.min !== undefined && d.days.min !== d.days.max ? t.sum.range(f.num(d.days.min), t.sum.days(d.days.max)) : t.sum.days(d.days.max));
      return has(d.areas?.join(f.list), days, d.fee && (d.fee.amount ? f.money(d.fee.amount, d.fee.currency) : t.sum.free), d.methods?.join(f.list), d.code && t.sum.code(d.code), Boolean(d.conditions?.length) && t.sum.conditions(d.conditions!.length), d.appliesTo, k.body);
    }
    return k.body;
  };
}

/** Facts or rules: a list to look through, and one form for adding and editing. `item` and `add`: what the link that led here is about. */
export default function Facts({ items, rules, canEdit, item, add }: { items: Entry[]; rules: boolean; canEdit: boolean; item?: string; add?: string }) {
  const t = useText(knowledge);
  const c = useText(common);
  const f = useFormat();
  const router = useRouter();
  const summary = useSummary();
  const { act, busy } = useAct();
  const forms = rules ? RULES : TEMPLATES;
  const nameOf = (x: Form) => (rules ? t.rule[x][0] : t.template[x as keyof typeof t.template]);
  const [form, setForm] = useState<Values | null>(() => {
    const asked = items.find((k) => k.id === item);
    const fresh = forms.find((x) => x === add);
    return !canEdit ? null : asked ? valuesOf(asked) : fresh ? blank(fresh) : null;
  });
  const [section, setSection] = useState<string | null>(null);
  const [state, setState] = useState<State | "">("");
  const [find, setFind] = useState("");
  const [asking, setAsking] = useState<Entry | null>(null);
  const word = find.trim().toLowerCase();
  const sectionOf = (k: Entry) => k.section ?? k.kind;
  const sections = (rules ? RULES : SECTIONS).filter((x) => rules || items.some((k) => sectionOf(k) === x));
  const inSection = items.filter((k) => !section || sectionOf(k) === section);
  // What was put away stays out of the way until it is asked for.
  const shown = inSection.filter((k) => (state ? k.state === state : k.state !== "archived") && (!word || `${k.title} ${k.body} ${JSON.stringify(k.data)}`.toLowerCase().includes(word)));
  const states = (["active", "needs_confirming", "draft", "scheduled", "expired", "archived"] as const).filter((x) => items.some((k) => k.state === x));

  function close() {
    setForm(null);
    if (item || add) router.replace(`/knowledge?s=${rules ? "rules" : "facts"}`, { scroll: false });
  }
  const review = (k: Entry, how: Review) => void act(k.id, `/api/knowledge/${k.id}/review`, { version: k.version, review: how }, { done: t.acted[how], toastError: true });
  async function remove() {
    await act("delete", `/api/knowledge/${asking!.id}`, null, { method: "DELETE", done: t.deleted, toastError: true });
    setAsking(null);
  }
  const actions = (k: Entry): MenuItem[] => [
    ...REVIEWS[k.state].map((r): MenuItem => ({ id: r, label: t.act[r], icon: ({ confirm: "check", approve: "check", archive: "eye-off", restore: "refresh-cw" } as const)[r], onSelect: () => review(k, r) })),
    { id: "delete", label: c.delete, icon: "trash-2", danger: true, onSelect: () => setAsking(k) },
  ];

  return (
    <>
      <div className={s.tools}>
        {items.length > 0 && (
          <label className={s.search}>
            <Icon name="search" size={17} />
            <input type="search" value={find} dir="auto" placeholder={t.search} aria-label={t.search} onChange={(e) => setFind(e.target.value)} />
          </label>
        )}
        {states.length > 1 && (
          <Select label={t.stateLabel} hideLabel className={s.states} value={state} onChange={(e) => setState(e.target.value as State | "")}>
            <option value="">{t.anyState}</option>
            {states.map((x) => (
              <option key={x} value={x}>
                {t.state[x]}
              </option>
            ))}
          </Select>
        )}
        {canEdit && (
          <Menu
            label={t.add} className={s.adding} items={forms.map((x) => ({ id: x, label: nameOf(x), onSelect: () => setForm(blank(x)) }))}
            trigger={
              <span className={s.add}>
                <Icon name="plus" size={18} />
                {t.add}
              </span>
            }
          />
        )}
      </div>
      {items.length > 0 && (
        <div className={s.kinds} role="group" aria-label={t.filter}>
          {[null, ...sections].map((k) => (
            <button key={k ?? "all"} type="button" className={cx(section === k && s.on)} aria-pressed={section === k} onClick={() => setSection(k)}>
              {k ? (rules ? t.rule[k][0] : t.section[k as Section]) : c.all} <b>{f.num(items.filter((x) => x.state !== "archived" && (!k || sectionOf(x) === k)).length)}</b>
            </button>
          ))}
        </div>
      )}

      <Card flush as="div">
        {shown.length ? (
          <Items>
            {shown.map((k) => (
              <Item
                key={k.id} title={<bdi>{k.title}</bdi>}
                more={
                  <>
                    <span className={s.clamp}><bdi>{summary(k)}</bdi></span>
                    <span className={s.meta}>
                      {!rules && !section && <span>{t.section[sectionOf(k) as Section]}</span>}
                      {k.state !== "draft" && k.state !== "archived" && <span>{t.meta.confirmed(f.ago(k.confirmed_at))}</span>}
                      {k.source_ref && <span className={s.source}>{t.meta.source("")}<bdi>{k.source_ref}</bdi></span>}
                      {k.version > 1 && <span>{t.meta.version(f.num(k.version))}</span>}
                      {k.valid_until && k.state !== "archived" && <span>{t.meta.until(f.shortDay(k.valid_until))}</span>}
                      {k.dates.from && (k.state === "scheduled" || k.state === "draft") && <span>{t.meta.from(f.shortDay(k.dates.from))}</span>}
                    </span>
                  </>
                }
                side={
                  <>
                    {k.state !== "active" && <Tag tone={TONE[k.state]}>{t.state[k.state]}</Tag>}
                    {canEdit && (
                      <>
                        {(k.state === "needs_confirming" || k.state === "draft") && (
                          <Button size="sm" icon="check" busy={busy === k.id} disabled={busy !== null} onClick={() => review(k, k.state === "draft" ? "approve" : "confirm")}>
                            {k.state === "draft" ? t.act.approve : t.act.confirm}
                          </Button>
                        )}
                        {k.state !== "archived" && (
                          <Button size="sm" tone="quiet" icon="pencil" iconOnly disabled={busy !== null} onClick={() => setForm(valuesOf(k))}>
                            {`${c.edit}: ${k.title}`}
                          </Button>
                        )}
                        <Menu label={t.act.menu(k.title)} items={actions(k)} trigger={<span className={s.dots}><Icon name="ellipsis" size={18} /></span>} />
                      </>
                    )}
                  </>
                }
              />
            ))}
          </Items>
        ) : items.length ? (
          <Empty compact icon="search" title={word ? t.empty.search : t.empty.kind} />
        ) : (
          <Empty icon="book-open" title={t.empty[rules ? "rules" : "facts"].title}>
            {t.empty[rules ? "rules" : "facts"].hint}
          </Empty>
        )}
      </Card>

      {form && <FactForm key={form.id ?? form.form} start={form} onDone={close} />}
      <Confirm open={asking !== null} title={t.deleteTitle(asking?.title ?? "")} confirm={c.delete} cancel={c.cancel} busy={busy === "delete"} onConfirm={remove} onCancel={() => setAsking(null)}>
        {t.deleteHint}
      </Confirm>
    </>
  );
}

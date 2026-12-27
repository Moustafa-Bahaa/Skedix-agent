"use client";

import { useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { agent } from "@/i18n/text/agent";
import { common } from "@/i18n/text/common";
import type { CommentCategory } from "@/modules/conversations/rules";
import type { Autonomy as Level, CustomRule, OPTIONAL_RULES, PolicySettings } from "@/modules/policy/settings";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Check, Choices, Input, Select } from "@/ui/Field";
import { Fields, Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { SaveBar } from "@/ui/SaveBar";
import { Empty } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";

type Optional = (typeof OPTIONAL_RULES)[number];

/** How far the agent may go, and who decides on the rest. Saved together through /api/policy. */
export default function Autonomy({ level: saved, settings: stored, canEdit }: { level: Level; settings: PolicySettings; canEdit: boolean }) {
  const t = useText(agent);
  const c = useText(common);
  const f = useFormat();
  const comma = useLocale() === "ar" ? "، " : ", ";
  const { act, busy, err } = useAct();
  const [level, setLevel] = useState<Level>(saved);
  const [s, setS] = useState(stored);
  const [base, setBase] = useState({ level: saved, s: stored });
  const [name, setName] = useState("");
  const [words, setWords] = useState("");
  const [category, setCategory] = useState<CommentCategory | "">("");
  const off = !canEdit || busy !== null;
  const dirty = level !== base.level || JSON.stringify(s) !== JSON.stringify(base.s);
  const change = (patch: Partial<PolicySettings>) => setS({ ...s, ...patch });

  async function save() {
    if (await act("save", "/api/policy", { autonomy: level, settings: s }, { method: "PUT", done: c.saved })) setBase({ level, s });
  }

  function addRule() {
    const list = words.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean);
    const rule: CustomRule = {
      id: `r-${Date.now().toString(36)}`, name: name.trim(), effect: "require_approval",
      when: { ...(list.length ? { words: list } : {}), ...(category ? { categories: [category] } : {}) },
    };
    change({ rules: [...s.rules, rule] });
    setName("");
    setWords("");
    setCategory("");
  }

  const describe = ({ when: w }: CustomRule) =>
    [
      w.words && t.own.has(w.words.join(comma)),
      w.categories && t.own.of(w.categories.map((x) => c.category[x]).join(comma)),
      w.platforms && t.own.on(w.platforms.map((p) => c.platform[p]).join(comma)),
      w.kinds && t.own.on(w.kinds.map((k) => c.kind[k]).join(comma)),
      w.confidenceBelow !== undefined && t.own.sure(f.percent(w.confidenceBelow)),
    ].filter(Boolean).join(comma);

  return (
    <>
      {!canEdit && <Notice>{c.onlyAdmins}</Notice>}
      <Card title={t.levels.label}>
        <Choices
          name="level" label={t.levels.label} value={level === "semi_autonomous" ? "semi_autonomous" : "suggest_only"} disabled={off} onChange={setLevel}
          options={(["suggest_only", "semi_autonomous"] as const).map((id) => ({ id, ...t.levels[id] }))}
        />
      </Card>

      <Card title={t.care.title} hint={t.care.hint}>
        <Fields>
          {(Object.keys(t.care.rules) as Optional[]).map((id) => (
            <Check key={id} as="switch" checked={!s.off.includes(id)} disabled={off} onChange={(e) => change({ off: e.target.checked ? s.off.filter((x) => x !== id) : [...s.off, id] })}>
              {t.care.rules[id]}
            </Check>
          ))}
        </Fields>
      </Card>

      <Card title={t.own.title} hint={t.own.hint} flush>
        {s.rules.length ? (
          <Items>
            {s.rules.map((r) => (
              <Item
                key={r.id} title={<bdi>{r.name}</bdi>} more={describe(r)}
                side={
                  <>
                    <Tag tone="warning">{r.effect === "escalate" ? t.own.escalate : t.own.approve}</Tag>
                    {canEdit && (
                      <Button size="sm" tone="danger" icon="trash-2" iconOnly disabled={off} onClick={() => change({ rules: s.rules.filter((x) => x.id !== r.id) })}>
                        {`${c.delete}: ${r.name}`}
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </Items>
        ) : (
          <Empty compact icon="shield" title={t.own.empty} />
        )}
        {canEdit && (
          <div style={{ padding: "var(--space-5)", borderBlockStart: "1px solid var(--color-border)", display: "grid", gap: "var(--space-4)", justifyItems: "start" }}>
            <Fields>
              <Input label={t.own.name} value={name} maxLength={100} dir="auto" placeholder={t.own.namePlaceholder} onChange={(e) => setName(e.target.value)} />
              <Input label={t.own.words} hint={t.own.wordsHint} value={words} dir="auto" placeholder={t.own.wordsPlaceholder} onChange={(e) => setWords(e.target.value)} />
              <Select label={t.own.category} value={category} onChange={(e) => setCategory(e.target.value as CommentCategory | "")}>
                <option value="">{t.own.any}</option>
                {Object.entries(c.category).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Fields>
            <Button icon="plus" disabled={off || !name.trim() || (!words.trim() && !category)} onClick={addRule}>
              {t.own.add}
            </Button>
          </div>
        )}
      </Card>

      <Card title={t.who.title}>
        <Fields>
          {(["low", "medium", "high"] as const).map((r) => (
            <Select key={r} label={t.who[r]} value={s.approvers[r]} disabled={off} onChange={(e) => change({ approvers: { ...s.approvers, [r]: e.target.value as "member" | "admin" } })}>
              <option value="member">{t.who.member}</option>
              <option value="admin">{t.who.admin}</option>
            </Select>
          ))}
          <Input label={t.who.hours} hint={t.who.hoursHint} type="number" min={1} max={720} value={s.approvalHours} disabled={off} onChange={(e) => change({ approvalHours: Math.min(720, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
        </Fields>
      </Card>
      {canEdit && <SaveBar dirty={dirty} busy={busy === "save"} err={err} onSave={save} />}
    </>
  );
}

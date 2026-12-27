"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { settings } from "@/i18n/text/settings";
import { Card } from "@/ui/Card";
import { Check, Input, Textarea } from "@/ui/Field";
import { Fields } from "@/ui/Items";
import { SaveBar } from "@/ui/SaveBar";
import { useAct } from "@/ui/useAct";
import s from "./settings.module.css";

const lines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean);

/** Keywords a Meta Business Suite automation answers, and what to do with comments that have no words. */
export default function AutomationRules({ skip, canEdit }: { skip: { noWords: boolean; keywords: string[]; waitMinutes: number }; canEdit: boolean }) {
  const t = useText(settings).meta;
  const c = useText(common);
  const { act, busy, err } = useAct();
  const [v, setV] = useState({ keywords: skip.keywords.join("\n"), wait: skip.waitMinutes, noWords: skip.noWords });
  const now = JSON.stringify(v);
  const [saved, setSaved] = useState(now);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (await act("save", "/api/settings", { brand: { skip: { noWords: v.noWords, keywords: lines(v.keywords), waitMinutes: v.wait } } }, { done: c.saved })) setSaved(now);
  }
  return (
    <Card as="form" title={t.title} hint={t.hint} onSubmit={save}>
      <Fields>
        <Textarea label={t.words} hint={t.wordsHint} rows={5} placeholder={"لينك\nlink\n1"} value={v.keywords} disabled={!canEdit} onChange={(e) => setV({ ...v, keywords: e.target.value })} />
        <div className={s.stack}>
          <Input label={t.wait} hint={t.waitHint} type="number" min={1} max={120} value={v.wait} disabled={!canEdit} onChange={(e) => setV({ ...v, wait: Math.max(1, Math.min(120, Number(e.target.value) || 1)) })} />
          <Check as="switch" checked={v.noWords} disabled={!canEdit} onChange={(e) => setV({ ...v, noWords: e.target.checked })}>
            {t.noWords}
          </Check>
        </div>
      </Fields>
      {canEdit && <SaveBar dirty={now !== saved} busy={busy === "save"} err={err} />}
    </Card>
  );
}

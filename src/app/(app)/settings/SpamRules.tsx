"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { settings } from "@/i18n/text/settings";
import { Card } from "@/ui/Card";
import { Check, Textarea } from "@/ui/Field";
import { Fields } from "@/ui/Items";
import { SaveBar } from "@/ui/SaveBar";
import { useAct } from "@/ui/useAct";
import s from "./settings.module.css";

const lines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean);

/** The owner decides what counts as spam. Nothing is closed as spam unless a rule here says so. */
export default function SpamRules({ rules, canEdit }: { rules: { words: string[]; links: boolean; allowedLinks: string[]; useAi: boolean }; canEdit: boolean }) {
  const t = useText(settings).spam;
  const { act, busy, err } = useAct();
  const [v, setV] = useState({ words: rules.words.join("\n"), links: rules.links, allowed: rules.allowedLinks.join("\n"), useAi: rules.useAi });
  const now = JSON.stringify(v);
  const [saved, setSaved] = useState(now);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (await act("save", "/api/settings", { brand: { spam: { words: lines(v.words), links: v.links, allowedLinks: lines(v.allowed), useAi: v.useAi } } }, { done: t.saved })) setSaved(now);
  }
  return (
    <Card as="form" title={t.title} hint={t.hint} onSubmit={save}>
      <Fields>
        <Textarea label={t.words} hint={t.wordsHint} rows={5} placeholder={t.wordsPlaceholder} value={v.words} disabled={!canEdit} onChange={(e) => setV({ ...v, words: e.target.value })} />
        <Textarea label={t.allowed} hint={t.allowedHint} rows={5} dir="ltr" placeholder="example.com" value={v.allowed} disabled={!canEdit} onChange={(e) => setV({ ...v, allowed: e.target.value })} />
      </Fields>
      <div className={s.stack}>
        <Check as="switch" checked={v.links} disabled={!canEdit} onChange={(e) => setV({ ...v, links: e.target.checked })}>
          {t.links}
        </Check>
        <Check as="switch" checked={v.useAi} hint={t.aiHint} disabled={!canEdit} onChange={(e) => setV({ ...v, useAi: e.target.checked })}>
          {t.ai}
        </Check>
      </div>
      {canEdit && <SaveBar dirty={now !== saved} busy={busy === "save"} err={err} />}
    </Card>
  );
}

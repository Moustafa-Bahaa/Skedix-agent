"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { settings } from "@/i18n/text/settings";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Confirm } from "@/ui/Dialog";
import { Check, Input, Textarea } from "@/ui/Field";
import { Fields } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { SaveBar } from "@/ui/SaveBar";
import { Empty } from "@/ui/State";
import { useAct } from "@/ui/useAct";
import s from "./settings.module.css";

interface Rule {
  id: string;
  enabled: boolean;
  triggers: string[];
  noWords: boolean;
  replies: string[];
}

const lines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean);
const toDraft = (r: Rule) => ({ ...r, triggers: r.triggers.join("\n"), replies: r.replies.join("\n") });
type Draft = ReturnType<typeof toDraft>;

/** Fixed replies for comments like "1" or "لينك": sent right away, no AI. */
export default function QuickReplies({ rules, maxPerHour, canEdit }: { rules: Rule[]; maxPerHour: number; canEdit: boolean }) {
  const t = useText(settings).quick;
  const c = useText(common);
  const { act, busy, err } = useAct();
  const [list, setList] = useState<Draft[]>(rules.map(toDraft));
  const [limit, setLimit] = useState(maxPerHour);
  const now = JSON.stringify([list, limit]);
  const [saved, setSaved] = useState(now);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const patch = (id: string, p: Partial<Draft>) => setList(list.map((r) => (r.id === id ? { ...r, ...p } : r)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNote(null);
    const quickReplies = list.map((r) => ({ id: r.id, enabled: r.enabled, noWords: r.noWords, triggers: lines(r.triggers), replies: lines(r.replies) }));
    if (await act("save", "/api/settings", { brand: { quickReplyMaxPerHour: limit, quickReplies } }, { done: t.saved })) setSaved(now);
  }

  async function backfill() {
    setAsking(false);
    setNote(null);
    const r = await act<{ sent?: number; left?: number }>("backfill", "/api/quick-replies/backfill", null);
    if (r) setNote(r.sent ? `${t.sent(r.sent)}${r.left ? ` ${t.sentMore}` : ""}` : t.none);
  }

  return (
    <Card as="form" title={t.title} hint={t.hint} onSubmit={save}>
      {!list.length && <Empty compact icon="message-circle" title={t.empty} />}
      {list.map((r, i) => (
        <fieldset key={r.id} className={s.rule}>
          <legend>{t.nth(i + 1)}</legend>
          <div className={s.between}>
            <Check as="switch" checked={r.enabled} disabled={!canEdit} onChange={(e) => patch(r.id, { enabled: e.target.checked })}>
              {r.enabled ? t.on : t.off}
            </Check>
            {canEdit && (
              <Button size="sm" tone="danger" icon="trash-2" onClick={() => setList(list.filter((x) => x.id !== r.id))}>
                {t.remove}
              </Button>
            )}
          </div>
          <Fields>
            <div className={s.stack}>
              <Textarea label={t.when} hint={t.whenHint} rows={4} value={r.triggers} disabled={!canEdit} onChange={(e) => patch(r.id, { triggers: e.target.value })} />
              <Check checked={r.noWords} disabled={!canEdit} onChange={(e) => patch(r.id, { noWords: e.target.checked })}>
                {t.noWords}
              </Check>
            </div>
            <Textarea label={t.reply} hint={t.replyHint} rows={4} placeholder={t.replyPlaceholder} value={r.replies} disabled={!canEdit} onChange={(e) => patch(r.id, { replies: e.target.value })} />
          </Fields>
        </fieldset>
      ))}
      {canEdit && (
        <>
          <div className={s.between}>
            <Button icon="plus" onClick={() => setList([...list, { id: `qr-${Math.random().toString(36).slice(2, 8)}`, enabled: true, triggers: "1\n2", noWords: false, replies: "" }])}>
              {t.add}
            </Button>
            <Button icon="send" busy={busy === "backfill"} disabled={busy !== null || now !== saved || !rules.some((r) => r.enabled)} onClick={() => setAsking(true)}>
              {busy === "backfill" ? t.backfilling : t.backfill}
            </Button>
          </div>
          <Input label={t.max} hint={t.maxHint} type="number" min={0} max={500} value={limit} onChange={(e) => setLimit(Math.max(0, Math.min(500, Number(e.target.value) || 0)))} />
          {note && <Notice tone="success">{note}</Notice>}
          <SaveBar dirty={now !== saved} busy={busy === "save"} err={err} />
        </>
      )}
      <Confirm open={asking} tone="primary" title={t.backfillTitle} confirm={t.backfillDo} cancel={c.cancel} onConfirm={backfill} onCancel={() => setAsking(false)}>
        {t.backfillHint}
      </Confirm>
    </Card>
  );
}

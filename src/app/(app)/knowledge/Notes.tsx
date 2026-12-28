"use client";

import { useState } from "react";
import { useFormat, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { knowledge } from "@/i18n/text/knowledge";
import type { MemoryRow } from "@/shared/types";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Confirm } from "@/ui/Dialog";
import { Input } from "@/ui/Field";
import { Fields, Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { Empty } from "@/ui/State";
import { useAct } from "@/ui/useAct";
import { toIso } from "./Facts";
import s from "./knowledge.module.css";

export default function Notes({ notes, canEdit }: { notes: MemoryRow[]; canEdit: boolean }) {
  const t = useText(knowledge);
  const c = useText(common);
  const f = useFormat();
  const { act, busy, err } = useAct();
  const [text, setText] = useState("");
  const [until, setUntil] = useState("");
  const [asking, setAsking] = useState<MemoryRow | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!(await act("save", "/api/memory", { text, expiresAt: toIso(until, true) }, { done: c.saved }))) return;
    setText("");
    setUntil("");
  }
  async function remove() {
    await act("delete", `/api/memory/${asking!.id}`, null, { method: "DELETE", done: t.deleted, toastError: true });
    setAsking(null);
  }

  return (
    <Card flush title={t.sections.notes} hint={t.about.notes}>
      {canEdit && (
        <form onSubmit={add} className={s.inline}>
          <Fields>
            <Input label={t.note.text} required maxLength={300} dir="auto" placeholder={t.note.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
            <Input label={t.note.until} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Fields>
          {err && <Notice tone="error">{err}</Notice>}
          <Button type="submit" icon="plus" busy={busy === "save"} disabled={!text.trim()}>
            {busy === "save" ? t.note.adding : c.add}
          </Button>
        </form>
      )}
      {notes.length ? (
        <Items>
          {notes.map((n) => (
            <Item
              key={n.id} title={<bdi>{n.text}</bdi>} more={n.expires_at && t.note.expires(f.day(n.expires_at))}
              side={
                canEdit && (
                  <Button size="sm" tone="quiet" icon="trash-2" iconOnly disabled={busy !== null} onClick={() => setAsking(n)}>
                    {`${c.delete}: ${n.text}`}
                  </Button>
                )
              }
            />
          ))}
        </Items>
      ) : (
        <Empty icon="pencil" title={t.empty.notes.title}>
          {t.empty.notes.hint}
        </Empty>
      )}
      <Confirm open={asking !== null} title={t.deleteTitle(asking?.text.slice(0, 60) ?? "")} confirm={c.delete} cancel={c.cancel} busy={busy === "delete"} onConfirm={remove} onCancel={() => setAsking(null)}>
        {t.deleteHint}
      </Confirm>
    </Card>
  );
}

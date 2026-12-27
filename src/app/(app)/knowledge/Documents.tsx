"use client";

import { useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { errorText } from "@/i18n/text/errors";
import { knowledge } from "@/i18n/text/knowledge";
import type { listDocuments } from "@/modules/knowledge/manage";
import type { DocumentRow } from "@/shared/types";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Confirm } from "@/ui/Dialog";
import { Input, Textarea } from "@/ui/Field";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { request, type RequestError } from "@/ui/request";
import { Empty } from "@/ui/State";
import { useAct } from "@/ui/useAct";
import s from "./knowledge.module.css";

type Doc = Awaited<ReturnType<typeof listDocuments>>[number];
interface Form {
  id: string | null;
  version: number;
  title: string;
  content: string;
  from: string | null;
  until: string | null;
  source: string | null;
}

export default function Documents({ documents, canEdit }: { documents: Doc[]; canEdit: boolean }) {
  const t = useText(knowledge);
  const c = useText(common);
  const f = useFormat();
  const locale = useLocale();
  const { act, busy, err, setErr } = useAct();
  const [opening, setOpening] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [asking, setAsking] = useState<Doc | null>(null);

  async function open(d: Doc) {
    setErr(null);
    setOpening(d.id);
    try {
      const doc = await request<DocumentRow>(`/api/knowledge/documents/${d.id}`, null, "GET");
      setForm({ id: doc.id, version: doc.version, title: doc.title, content: doc.content, from: doc.valid_from, until: doc.valid_until, source: doc.source_ref });
    } catch (e) {
      setErr(errorText(locale, e as RequestError));
    } finally {
      setOpening(null);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const document = { title: form.title, content: form.content, sourceRef: form.source, validFrom: form.from, validUntil: form.until };
    const ok = form.id ? await act("save", `/api/knowledge/documents/${form.id}`, { version: form.version, document }, { method: "PUT", done: c.saved }) : await act("save", "/api/knowledge/documents", document, { done: c.saved });
    if (ok) setForm(null);
  }
  async function remove() {
    await act("delete", `/api/knowledge/documents/${asking!.id}`, null, { method: "DELETE", done: t.deleted, toastError: true });
    setAsking(null);
  }

  if (form) {
    return (
      <Card as="form" title={form.id ? t.editing(t.doc.one) : t.adding(t.doc.one)} onSubmit={save}>
        <Input label={t.doc.title} required maxLength={200} dir="auto" value={form.title} readOnly={!canEdit} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <Textarea label={t.doc.text} hint={t.doc.limit} rows={16} required maxLength={50_000} value={form.content} readOnly={!canEdit} onChange={(e) => setForm({ ...form, content: e.target.value })} />
        {err && <Notice tone="error">{err}</Notice>}
        <div className={s.actions}>
          {canEdit && (
            <Button type="submit" tone="primary" busy={busy === "save"}>
              {busy === "save" ? c.saving : c.save}
            </Button>
          )}
          <Button tone="quiet" disabled={busy !== null} onClick={() => (setErr(null), setForm(null))}>
            {canEdit ? c.cancel : c.close}
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <>
      {err && <Notice tone="error">{err}</Notice>}
      <Card
        flush title={t.sections.documents} hint={t.about.documents}
        action={
          canEdit && (
            <Button size="sm" icon="plus" onClick={() => setForm({ id: null, version: 0, title: "", content: "", from: null, until: null, source: null })}>
              {t.add}
            </Button>
          )
        }
      >
        {documents.length ? (
          <Items>
            {documents.map((d) => (
              <Item
                key={d.id} title={<bdi>{d.title}</bdi>} more={t.updated(f.day(d.updated_at))}
                side={
                  <>
                    <Button size="sm" busy={opening === d.id} disabled={opening !== null || busy !== null} onClick={() => open(d)}>
                      {opening === d.id ? t.doc.opening : canEdit ? t.doc.openEdit : c.open}
                    </Button>
                    {canEdit && (
                      <Button size="sm" tone="quiet" icon="trash-2" iconOnly disabled={busy !== null} onClick={() => setAsking(d)}>
                        {`${c.delete}: ${d.title}`}
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </Items>
        ) : (
          <Empty icon="file-text" title={t.empty.documents.title}>
            {t.empty.documents.hint}
          </Empty>
        )}
      </Card>
      <Confirm open={asking !== null} title={t.deleteTitle(asking?.title ?? "")} confirm={c.delete} cancel={c.cancel} busy={busy === "delete"} onConfirm={remove} onCancel={() => setAsking(null)}>
        {t.deleteHint}
      </Confirm>
    </>
  );
}

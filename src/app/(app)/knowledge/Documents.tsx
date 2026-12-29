"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { errorText } from "@/i18n/text/errors";
import { knowledge } from "@/i18n/text/knowledge";
import type { listDocuments, previewDocument, Review } from "@/modules/knowledge/manage";
import type { State } from "@/modules/knowledge/item";
import type { DocumentRow } from "@/shared/types";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Confirm } from "@/ui/Dialog";
import { Input, Textarea } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Item, Items } from "@/ui/Items";
import { Menu, type MenuItem } from "@/ui/Menu";
import { Notice } from "@/ui/Notice";
import { request, type RequestError } from "@/ui/request";
import { Empty } from "@/ui/State";
import { Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import { TONE } from "./Facts";
import { toDay, toIso } from "./form";
import s from "./knowledge.module.css";
import { ACCEPT, readTextFile, type ReadFile } from "./textFile";

type Doc = Awaited<ReturnType<typeof listDocuments>>[number];
type Preview = Awaited<ReturnType<typeof previewDocument>>;
type DocReview = Exclude<Review, "confirm">;
interface Form {
  id: string | null;
  version: number;
  title: string;
  content: string;
  from: string | null;
  until: string;
  source: string | null;
}
const REVIEWS: Record<State, DocReview[]> = { active: ["archive"], draft: ["approve", "archive"], scheduled: ["archive"], expired: ["archive"], needs_confirming: ["archive"], archived: ["restore"] };

/** Longer texts: written or read from a file, then looked at in the parts they become, and only then put to use. */
export default function Documents({ documents, canEdit, item }: { documents: Doc[]; canEdit: boolean; item?: string }) {
  const t = useText(knowledge);
  const c = useText(common);
  const f = useFormat();
  const locale = useLocale();
  const router = useRouter();
  const { act, busy, err, setErr } = useAct();
  const [opening, setOpening] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [file, setFile] = useState<Extract<ReadFile, { ok: false }> | null>(null);
  const [old, setOld] = useState(false);
  const [asking, setAsking] = useState<Doc | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const change = (patch: Partial<Form>) => setForm((x) => x && { ...x, ...patch });

  const open = useCallback(async (id: string) => {
    setErr(null);
    setOpening(id);
    try {
      const doc = await request<DocumentRow>(`/api/knowledge/documents/${id}`, null, "GET");
      // The dates of a draft and of what was put away are how those are marked, not the owner's own.
      const marked = (iso: string | null) => Boolean(iso && (iso.startsWith("9999") || iso.startsWith("1970")));
      setForm({ id: doc.id, version: doc.version, title: doc.title, content: doc.content, from: marked(doc.valid_from) ? null : doc.valid_from, until: marked(doc.valid_until) ? "" : toDay(doc.valid_until), source: doc.source_ref });
    } catch (e) {
      setErr(errorText(locale, e as RequestError));
    } finally {
      setOpening(null);
    }
  }, [locale, setErr]);
  useEffect(() => {
    if (item) void open(item);
  }, [item, open]);

  function close() {
    setErr(null);
    setForm(null);
    setPreview(null);
    setFile(null);
    setOld(false);
    if (item) router.replace("/knowledge?s=documents", { scroll: false });
  }
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    e.target.value = ""; // so that the same file can be picked again
    if (!chosen) return;
    const read = await readTextFile(chosen);
    setFile(read.ok ? null : read);
    if (!read.ok) return;
    setOld(read.old);
    setForm((x) => x && { ...x, title: x.title.trim() || read.title, content: read.text, source: chosen.name.slice(0, 500) });
  }
  async function look(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const made = await act<Preview>("preview", "/api/knowledge/documents/preview", { id: form.id, title: form.title, content: form.content }, { still: true });
    if (made) setPreview(made);
  }
  async function save(draft: boolean) {
    if (!form) return;
    const document = { title: form.title, content: form.content, sourceRef: form.source, validFrom: draft ? null : form.from, validUntil: toIso(form.until, true), ...(draft ? { draft } : {}) };
    const label = draft ? "draft" : "save";
    const ok = form.id ? await act(label, `/api/knowledge/documents/${form.id}`, { version: form.version, document }, { method: "PUT", done: c.saved }) : await act(label, "/api/knowledge/documents", document, { done: c.saved });
    if (ok) close();
  }
  const review = (d: Doc, how: DocReview) => void act(d.id, `/api/knowledge/documents/${d.id}/review`, { version: d.version, review: how }, { done: t.acted[how], toastError: true });
  async function remove() {
    await act("delete", `/api/knowledge/documents/${asking!.id}`, null, { method: "DELETE", done: t.deleted, toastError: true });
    setAsking(null);
  }

  if (form && preview) {
    return (
      <Card title={t.doc.review} hint={t.doc.reviewHint} action={<Tag>{t.doc.parts(preview.parts.length)}</Tag>}>
        {preview.duplicate && <Notice tone="error">{t.doc.duplicate(preview.duplicate.title)}</Notice>}
        {preview.sensitive && <Notice tone="warning">{t.doc.sensitive}</Notice>}
        {preview.instructions && <Notice tone="warning">{t.doc.instructions}</Notice>}
        {old && <Notice tone="warning">{t.doc.old}</Notice>}
        <ol className={s.parts} aria-label={form.title}>
          {preview.parts.map((p, i) => (
            <li key={i}>
              <small>{t.meta.part(f.num(i + 1))}</small>
              <p dir="auto">{p}</p>
            </li>
          ))}
        </ol>
        {err && <Notice tone="error">{err}</Notice>}
        <div className={s.actions}>
          <Button tone="primary" busy={busy === "save"} disabled={busy !== null || preview.duplicate !== null} onClick={() => save(false)}>
            {busy === "save" ? c.saving : t.approve}
          </Button>
          <Button busy={busy === "draft"} disabled={busy !== null || preview.duplicate !== null} onClick={() => save(true)}>
            {t.saveDraft}
          </Button>
          <Button tone="quiet" disabled={busy !== null} onClick={() => (setErr(null), setPreview(null))}>
            {t.doc.back}
          </Button>
        </div>
      </Card>
    );
  }
  if (form) {
    return (
      <Card as="form" title={form.id ? t.editing(t.doc.one) : t.adding(t.doc.one)} onSubmit={look}>
        {canEdit && (
          <div className={s.file}>
            <input ref={picker} type="file" accept={ACCEPT} hidden onChange={pick} />
            <Button size="sm" icon="paperclip" onClick={() => picker.current?.click()}>
              {t.doc.file}
            </Button>
            <small>{t.doc.fileHint}</small>
          </div>
        )}
        {file && <Notice tone="error">{file.why === "type" ? t.doc.bad.type(file.type || "?") : t.doc.bad[file.why]}</Notice>}
        <Input label={t.doc.title} required maxLength={200} dir="auto" value={form.title} readOnly={!canEdit} onChange={(e) => change({ title: e.target.value })} />
        <Textarea label={t.doc.text} hint={t.doc.limit} rows={14} required maxLength={50_000} value={form.content} readOnly={!canEdit} onChange={(e) => change({ content: e.target.value })} />
        <div className={s.pair}>
          <Input label={t.source} maxLength={500} dir="auto" value={form.source ?? ""} readOnly={!canEdit} onChange={(e) => change({ source: e.target.value || null })} />
          <Input label={t.doc.until} type="date" value={form.until} readOnly={!canEdit} onChange={(e) => change({ until: e.target.value })} />
        </div>
        {err && <Notice tone="error">{err}</Notice>}
        <div className={s.actions}>
          {canEdit && (
            <Button type="submit" tone="primary" busy={busy === "preview"}>
              {busy === "preview" ? t.doc.previewing : t.doc.preview}
            </Button>
          )}
          <Button tone="quiet" disabled={busy !== null} onClick={close}>
            {canEdit ? c.cancel : c.close}
          </Button>
        </div>
      </Card>
    );
  }
  const actions = (d: Doc): MenuItem[] => [
    ...REVIEWS[d.state].map((r): MenuItem => ({ id: r, label: t.act[r], icon: ({ approve: "check", archive: "eye-off", restore: "refresh-cw" } as const)[r], onSelect: () => review(d, r) })),
    { id: "delete", label: c.delete, icon: "trash-2", danger: true, onSelect: () => setAsking(d) },
  ];
  return (
    <>
      {err && <Notice tone="error">{err}</Notice>}
      <Card
        flush title={t.sections.documents} hint={t.about.documents}
        action={
          canEdit && (
            <Button size="sm" icon="plus" onClick={() => setForm({ id: null, version: 0, title: "", content: "", from: null, until: "", source: null })}>
              {t.add}
            </Button>
          )
        }
      >
        {documents.length ? (
          <Items>
            {documents.map((d) => (
              <Item
                key={d.id} title={<bdi>{d.title}</bdi>}
                more={
                  <span className={s.meta}>
                    <span>{t.updated(f.day(d.updated_at))}</span>
                    {d.source_ref && <span className={s.source}>{t.meta.source("")}<bdi>{d.source_ref}</bdi></span>}
                    {d.version > 1 && <span>{t.meta.version(f.num(d.version))}</span>}
                  </span>
                }
                side={
                  <>
                    {d.state !== "active" && <Tag tone={TONE[d.state]}>{t.state[d.state]}</Tag>}
                    <Button size="sm" busy={opening === d.id} disabled={opening !== null || busy !== null} onClick={() => open(d.id)}>
                      {opening === d.id ? t.doc.opening : canEdit ? t.doc.openEdit : c.open}
                    </Button>
                    {canEdit && <Menu label={t.act.menu(d.title)} items={actions(d)} trigger={<span className={s.dots}><Icon name="ellipsis" size={18} /></span>} />}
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

"use client";

import { useState } from "react";
import type { listDocuments, listKnowledge } from "@/modules/knowledge/manage";
import type { DocumentRow, MemoryRow } from "@/shared/types";
import { day } from "../format";
import { Empty } from "../ui";
import { useAct } from "@/ui/useAct";

type Item = Awaited<ReturnType<typeof listKnowledge>>[number];
type Doc = Awaited<ReturnType<typeof listDocuments>>[number];

const KIND: Record<string, string> = { product: "منتج أو خدمة", pricing: "سعر", policy: "سياسة", question: "سؤال وإجابته", guideline: "طريقة رد", restricted_topic: "موضوع ممنوع" };
const STATE: Record<Item["state"], { label: string; tone: string } | null> = {
  active: null,
  scheduled: { label: "لسه مابدأش", tone: "wait" },
  expired: { label: "انتهى، ومش بيتستخدم", tone: "bad" },
  needs_confirming: { label: "عدى عليه 90 يوم: افتحه واحفظه لو لسه صح", tone: "wait" },
};

/** A date box gives a day; the person means their own day, start or end of it. */
const toIso = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? "23:59:59" : "00:00:00"}`).toISOString() : null);
const toDay = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-CA").format(new Date(iso)) : "");

interface Form {
  id: string | null;
  version: number;
  kind: string;
  title: string;
  body: string;
  source: string;
  from: string;
  until: string;
  amount: string;
  currency: string;
  per: string;
  url: string;
  available: boolean;
  words: string;
}
const blank = (kind: string): Form => ({ id: null, version: 0, kind, title: "", body: "", source: "", from: "", until: "", amount: "", currency: "EGP", per: "", url: "", available: true, words: "" });

function edit(k: Item): Form {
  const d = k.data as { amount?: number; currency?: string; per?: string; url?: string; available?: boolean; words?: string[] };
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
    : f.kind === "restricted_topic" ? { words: f.words.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean) }
    : null;
  return { kind: f.kind, title: f.title, body: f.body, sourceRef: f.source.trim() || null, validFrom: toIso(f.from, false), validUntil: toIso(f.until, true), ...(data ? { data } : {}) };
}

export function Items({ items, rules, canEdit }: { items: Item[]; rules: boolean; canEdit: boolean }) {
  const kinds = rules ? ["guideline", "restricted_topic"] : ["question", "pricing", "product", "policy"];
  const { act, busy, err, setErr } = useAct();
  const [f, setF] = useState<Form | null>(null);
  const [find, setFind] = useState("");
  const set = (patch: Partial<Form>) => setF((x) => x && { ...x, ...patch });
  const shown = items.filter((k) => !find.trim() || `${k.title} ${k.body}`.toLowerCase().includes(find.trim().toLowerCase()));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!f) return;
    const r = f.id ? await act("save", `/api/knowledge/${f.id}`, { version: f.version, item: toInput(f) }, { method: "PUT" }) : await act("save", "/api/knowledge", toInput(f));
    if (r) setF(null);
  }
  async function remove(k: Item) {
    if (window.confirm(`تمسح «${k.title}»؟`)) await act(k.id, `/api/knowledge/${k.id}`, null, { method: "DELETE" });
  }

  return (
    <>
      {canEdit && !f && (
        <div className="row">
          {kinds.map((k) => (
            <button key={k} type="button" className="btn small" onClick={() => (setF(blank(k)), setErr(null))}>
              + {KIND[k]}
            </button>
          ))}
        </div>
      )}
      {f && (
        <form className="editor" onSubmit={save} aria-label={KIND[f.kind]}>
          <h2>{f.id ? `تعديل ${KIND[f.kind]}` : `${KIND[f.kind]} جديد`}</h2>
          <label className="field">
            <span>{{ question: "السؤال", guideline: "القاعدة", restricted_topic: "اسم الموضوع", pricing: "سعر إيه" }[f.kind] ?? "الاسم"}</span>
            <input className="input" required maxLength={200} value={f.title} autoFocus onChange={(e) => set({ title: e.target.value })} />
          </label>
          {f.kind === "pricing" && (
            <div className="row">
              <label className="field">
                <span>المبلغ</span>
                <input className="input" type="number" min={0} step="any" required value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
              </label>
              <label className="field">
                <span>العملة</span>
                <select className="input" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {[...new Set([f.currency, "EGP", "USD", "SAR", "AED", "KWD", "EUR"])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>لكل إيه، لو فيه</span>
                <input className="input" maxLength={50} value={f.per} onChange={(e) => set({ per: e.target.value })} placeholder="شهر، قطعة" />
              </label>
            </div>
          )}
          {f.kind === "restricted_topic" ? (
            <label className="field">
              <span>الكلمات اللي بتدل عليه</span>
              <input className="input" required value={f.words} onChange={(e) => set({ words: e.target.value })} placeholder="سياسة، انتخابات" />
              <small>افصل بينهم بفاصلة. أي رسالة فيها كلمة منهم هتتحول ليك.</small>
            </label>
          ) : (
            <label className="field">
              <span>{f.kind === "question" ? "الإجابة" : "التفاصيل"}</span>
              <textarea className="input" maxLength={2000} required={f.kind === "question" || f.kind === "policy"} value={f.body} onChange={(e) => set({ body: e.target.value })} />
            </label>
          )}
          {f.kind === "product" && (
            <>
              <label className="field">
                <span>لينك، لو فيه</span>
                <input className="input ltr" type="url" maxLength={500} value={f.url} onChange={(e) => set({ url: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={f.available} onChange={(e) => set({ available: e.target.checked })} />
                <span>متاح دلوقتي</span>
              </label>
            </>
          )}
          <details>
            <summary>المدة والمصدر</summary>
            <div className="grid2">
              <label className="field">
                <span>يبدأ من</span>
                <input className="input" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
              </label>
              <label className="field">
                <span>ينتهي يوم</span>
                <input className="input" type="date" value={f.until} onChange={(e) => set({ until: e.target.value })} />
              </label>
              <label className="field">
                <span>جبتها منين</span>
                <input className="input" maxLength={500} value={f.source} onChange={(e) => set({ source: e.target.value })} />
              </label>
            </div>
          </details>
          {err && <div className="notice bad" role="alert">{err}</div>}
          <div className="row">
            <button className="btn primary" disabled={busy !== null}>
              {busy === "save" ? "بيتحفظ..." : "احفظ"}
            </button>
            <button type="button" className="btn quiet" onClick={() => setF(null)}>
              إلغاء
            </button>
          </div>
        </form>
      )}
      {!f && err && <div className="notice bad" role="alert">{err}</div>}
      {items.length > 8 && (
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="sr">دوّر</span>
          <input className="input" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="دوّر" />
        </label>
      )}
      {shown.length ? (
        <ul className="lines">
          {shown.map((k) => {
            const d = k.data as { amount?: number; currency?: string; per?: string; available?: boolean; words?: string[] };
            const state = STATE[k.state];
            return (
              <li key={k.id}>
                <span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="tag">{KIND[k.kind]}</span>
                    <b>{k.title}</b>
                    {k.kind === "pricing" && (
                      <span className="ltr">
                        {d.amount} {d.currency}
                        {d.per && ` / ${d.per}`}
                      </span>
                    )}
                    {d.available === false && <span className="tag tone-wait">مش متاح</span>}
                    {state && <span className={`tag tone-${state.tone}`}>{state.label}</span>}
                  </span>
                  <span className="muted clamp">{k.kind === "restricted_topic" ? d.words?.join("، ") : k.body}</span>
                </span>
                {canEdit && (
                  <span className="spacer row" style={{ gap: 4 }}>
                    <button type="button" className="btn small quiet" disabled={busy !== null} onClick={() => (setF(edit(k)), setErr(null), window.scrollTo({ top: 0 }))}>
                      عدّل
                    </button>
                    <button type="button" className="btn small quiet danger" disabled={busy !== null} onClick={() => remove(k)}>
                      امسح
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>{find ? "مفيش حاجة بالكلمة دي." : rules ? "لسه مفيش قواعد. مثلًا: «ابدأ بالاسم»، أو موضوع ممنوع زي السياسة." : "لسه مفيش معلومات. ابدأ بأكتر سؤال بيتكرر عليك."}</Empty>
      )}
    </>
  );
}

export function Documents({ documents, canEdit }: { documents: Doc[]; canEdit: boolean }) {
  const { act, busy, err, setErr } = useAct();
  const [f, setF] = useState<{ id: string | null; version: number; title: string; content: string; from: string | null; until: string | null; source: string | null } | null>(null);

  async function open(d: Doc) {
    setErr(null);
    const res = await fetch(`/api/knowledge/documents/${d.id}`);
    const doc = (await res.json().catch(() => null)) as DocumentRow | { error?: string } | null;
    if (!res.ok || !doc || !("content" in doc)) return setErr((doc as { error?: string } | null)?.error ?? "المستند مافتحش");
    setF({ id: doc.id, version: doc.version, title: doc.title, content: doc.content, from: doc.valid_from, until: doc.valid_until, source: doc.source_ref });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!f) return;
    const document = { title: f.title, content: f.content, sourceRef: f.source, validFrom: f.from, validUntil: f.until };
    const r = f.id ? await act("save", `/api/knowledge/documents/${f.id}`, { version: f.version, document }, { method: "PUT" }) : await act("save", "/api/knowledge/documents", document);
    if (r) setF(null);
  }

  return (
    <>
      {canEdit && !f && (
        <div className="row">
          <button type="button" className="btn small" onClick={() => setF({ id: null, version: 0, title: "", content: "", from: null, until: null, source: null })}>
            + مستند
          </button>
        </div>
      )}
      {f && (
        <form className="editor" onSubmit={save} aria-label="مستند">
          <label className="field">
            <span>العنوان</span>
            <input className="input" required maxLength={200} value={f.title} readOnly={!canEdit} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </label>
          <label className="field">
            <span>النص</span>
            <textarea className="input" style={{ minHeight: 280 }} required maxLength={50_000} value={f.content} readOnly={!canEdit} onChange={(e) => setF({ ...f, content: e.target.value })} />
          </label>
          {err && <div className="notice bad" role="alert">{err}</div>}
          <div className="row">
            {canEdit && (
              <button className="btn primary" disabled={busy !== null}>
                {busy === "save" ? "بيتحفظ..." : "احفظ"}
              </button>
            )}
            <button type="button" className="btn quiet" onClick={() => setF(null)}>
              {canEdit ? "إلغاء" : "اقفل"}
            </button>
          </div>
        </form>
      )}
      {!f && err && <div className="notice bad" role="alert">{err}</div>}
      {documents.length ? (
        <ul className="lines">
          {documents.map((d) => (
            <li key={d.id}>
              <b>{d.title}</b>
              <span className="muted">آخر تعديل {day(d.updated_at)}</span>
              <span className="spacer row" style={{ gap: 4 }}>
                <button type="button" className="btn small quiet" disabled={busy !== null} onClick={() => open(d)}>
                  {canEdit ? "افتح وعدّل" : "افتح"}
                </button>
                {canEdit && (
                  <button type="button" className="btn small quiet danger" disabled={busy !== null} onClick={() => window.confirm(`تمسح «${d.title}»؟`) && act(d.id, `/api/knowledge/documents/${d.id}`, null, { method: "DELETE" })}>
                    امسح
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>لسه مفيش مستندات.</Empty>
      )}
    </>
  );
}

export function Notes({ notes, canEdit }: { notes: MemoryRow[]; canEdit: boolean }) {
  const { act, busy, err } = useAct();
  const [text, setText] = useState("");
  const [until, setUntil] = useState("");
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await act("save", "/api/memory", { text, expiresAt: toIso(until, true) })) {
      setText("");
      setUntil("");
    }
  }
  return (
    <>
      {canEdit && (
        <form className="inline-form" onSubmit={add}>
          <label className="field" style={{ flex: "3 1 280px" }}>
            <span>ملاحظة جديدة</span>
            <input className="input" required maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="العرض على الكورس بيخلص يوم الجمعة" />
          </label>
          <label className="field">
            <span>تنتهي يوم، لو ليها آخر</span>
            <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
          <button className="btn" disabled={busy !== null || !text.trim()}>
            {busy === "save" ? "بتتضاف..." : "ضيف"}
          </button>
        </form>
      )}
      {err && <div className="notice bad" role="alert">{err}</div>}
      {notes.length ? (
        <ul className="lines">
          {notes.map((n) => (
            <li key={n.id}>
              <span>{n.text}</span>
              {n.expires_at && <span className="muted">لحد {day(n.expires_at)}</span>}
              {canEdit && (
                <button type="button" className="btn small quiet danger spacer" disabled={busy !== null} onClick={() => act(n.id, `/api/memory/${n.id}`, null, { method: "DELETE" })}>
                  امسح
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty>لسه مفيش ملاحظات.</Empty>
      )}
    </>
  );
}

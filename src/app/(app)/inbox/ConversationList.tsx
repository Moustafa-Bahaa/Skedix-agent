"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface ListItem {
  id: string;
  href: string;
  on: boolean;
  quiet: boolean;
  unread: boolean;
  important: boolean;
  /** Who takes care of it, if anyone. */
  owner: string | null;
  name: string;
  initial: string;
  platform: "facebook" | "instagram";
  time: string;
  text: string;
  source: string;
  tag: { cls: string; label: string };
}

const REPLY_MAX = 30;

/**
 * The conversation list. "تحديد" turns on picking several conversations, to send
 * them one reply or close them together.
 */
export default function ConversationList({ items, empty }: { items: ListItem[]; empty: React.ReactNode }) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"reply" | "done" | "spam" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const all = items.length > 0 && items.every((i) => picked.has(i.id));
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const stop = () => {
    setPicking(false);
    setPicked(new Set());
    setText("");
  };

  async function run(action: "reply" | "done" | "spam") {
    const ids = [...picked];
    setBusy(action);
    setNote(null);
    try {
      const res = await fetch("/api/conversations/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "reply" ? { action, ids, text } : { action, ids }),
      });
      const body = (await res.json().catch(() => ({}))) as { done?: string[]; failed?: { id: string; error: string }[]; left?: string[]; gone?: string[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "حصلت مشكلة، جرّب تاني");
      const done = body.done?.length ?? 0;
      const failed = body.failed?.length ?? 0;
      const left = body.left?.length ?? 0;
      const verb = action === "reply" ? "اتبعت الرد لـ" : action === "spam" ? "اتعلّم سبام" : "اتقفلت";
      const parts = [`${verb} ${done}`];
      if (body.gone?.length) parts.push(`${body.gone.length} صاحبه مسح الكومنت فاتقفل`);
      if (failed) parts.push(`${failed} موصلش${body.failed?.[0] ? `: ${body.failed[0].error}` : ""}`);
      if (left) parts.push(`${left} لسه، ابعتهم تاني`);
      setNote({ ok: !failed, text: parts.join("، ") });
      const keep = new Set([...(body.left ?? []), ...(body.failed ?? []).map((f) => f.id)]);
      setPicked(keep);
      if (!keep.size && !failed) {
        setPicking(false);
        setText("");
      }
      router.refresh();
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {items.length > 0 && (
        <div className="pickbar">
          {picking ? (
            <>
              <label className="pick-all">
                <input
                  type="checkbox"
                  checked={all}
                  onChange={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))}
                />
                <span>{picked.size ? `اخترت ${picked.size}` : "اختار الكل"}</span>
              </label>
              <button type="button" className="btn quiet" onClick={stop}>
                إلغاء
              </button>
            </>
          ) : (
            <button type="button" className="btn quiet" onClick={() => { setPicking(true); setNote(null); }}>
              تحديد أكتر من واحدة
            </button>
          )}
        </div>
      )}

      <div className="items">
        {items.map((c) => {
          const inner = (
            <>
              <span className="top">
                <span className="who">
                  {picking ? (
                    <input type="checkbox" className="pick" checked={picked.has(c.id)} readOnly tabIndex={-1} aria-hidden="true" />
                  ) : (
                    <span className={`avatar ${c.platform}`} aria-hidden="true">
                      {c.initial}
                    </span>
                  )}
                  <span>{c.name}</span>
                </span>
                {c.unread && <span className="new" title="جديدة، لسه ما اتقرتش" role="img" aria-label="غير مقروءة" />}
                <span className="muted" style={{ fontSize: 12, flex: "none" }}>
                  {c.time}
                </span>
              </span>
              <span className="text">{c.text}</span>
              <span className="tags">
                <span className={`tag ${c.platform === "facebook" ? "fb" : "ig"}`}>{c.source}</span>
                <span className={`tag ${c.tag.cls}`}>{c.tag.label}</span>
                {c.important && <span className="tag important">مهمة</span>}
                {c.owner && <span className="tag">{c.owner}</span>}
              </span>
            </>
          );
          return picking ? (
            <button
              key={c.id}
              type="button"
              role="checkbox"
              aria-checked={picked.has(c.id)}
              className={`item pickable${picked.has(c.id) ? " on" : ""}`}
              onClick={() => toggle(c.id)}
            >
              {inner}
            </button>
          ) : (
            <Link key={c.id} href={c.href} className={`item${c.on ? " on" : ""}${c.quiet ? " quiet" : ""}${c.unread ? " unread" : ""}`} aria-current={c.on ? "true" : undefined}>
              {inner}
            </Link>
          );
        })}
        {!items.length && empty}
      </div>

      {picking && (picked.size > 0 || note) && (
        <div className="bulk">
          {picked.size > 0 && (
            <>
              <label className="sr" htmlFor="bulk-text">
                رد واحد للكل
              </label>
              <textarea
                id="bulk-text"
                className="input"
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="رد واحد يتبعت للكل. اكتب {name} لو عايز اسم كل واحد يتحط مكانها"
              />
              {picked.size > REPLY_MAX && <small className="muted">الرد يتبعت لـ {REPLY_MAX} بالكتير في المرة، شيل شوية من الاختيار.</small>}
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!!busy || !text.trim() || picked.size > REPLY_MAX}
                  onClick={() => run("reply")}
                >
                  {busy === "reply" ? "بيتبعت…" : `ابعت لـ ${picked.size}`}
                </button>
                <button type="button" className="btn" disabled={!!busy} onClick={() => run("done")}>
                  {busy === "done" ? "بيتقفل…" : "خلصت منهم"}
                </button>
                <button type="button" className="btn quiet danger" disabled={!!busy} onClick={() => run("spam")}>
                  {busy === "spam" ? "…" : "سبام"}
                </button>
              </div>
            </>
          )}
          {note && (
            <p className={`notice ${note.ok ? "ok" : "bad"}`} role="status">
              {note.text}
            </p>
          )}
        </div>
      )}
    </>
  );
}

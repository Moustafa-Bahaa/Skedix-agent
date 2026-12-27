"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Copilot, { type CopilotProps } from "./Copilot";
import Thread, { type ThreadProps } from "./Thread";

type Shared = "text" | "setText" | "act" | "busy" | "err" | "sentNote" | "notFound" | "clearSent" | "openCopilot";

interface Props extends Omit<ThreadProps, Shared> {
  panel: CopilotProps["panel"];
  /** Unread up to this inbound message; null when there is nothing new. */
  unreadUpTo: string | null;
}

const PLATFORM = { facebook: "فيسبوك", instagram: "إنستجرام" };

/**
 * One open conversation: the thread and the copilot beside it. They share the reply box, so
 * a suggestion lands where the person writes, and one place talks to the server.
 */
export default function Conversation({ panel, unreadUpTo, ...thread }: Props) {
  const { conv, draft } = thread;
  const router = useRouter();
  const [text, setText] = useState(draft?.text ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!unreadUpTo) return;
    // Not worth an error on screen: it stays unread, and the next look marks it.
    void fetch(`/api/conversations/${conv.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "read", upTo: unreadUpTo }) })
      .then((r) => r.ok && router.refresh())
      .catch(() => undefined);
  }, [conv.id, unreadUpTo, router]);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  async function act<T = unknown>(body: object, label: string): Promise<T | null> {
    setBusy(label);
    setErr(null);
    try {
      const res = await fetch(`/api/conversations/${conv.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        router.refresh(); // someone else may have answered, or the outcome is now unknown
        // 502: the platform's own words, often in English.
        throw new Error(label === "send" && res.status === 502 && json.error ? `الرد ماتبعتش. السبب من ${PLATFORM[conv.platform]}: ${json.error}` : (json.error ?? "حصل خطأ"));
      }
      if (label === "check") setNotFound(json.settled === false);
      if (label === "send") {
        setText("");
        setSentNote(true);
      }
      if (label !== "assist") router.refresh();
      return json as T;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }

  const write = (t: string) => {
    setText(t);
    setSentNote(false);
    setOpen(false);
    document.getElementById("reply")?.focus();
  };

  return (
    <>
      <main className="panel thread">
        <Thread {...thread} {...{ text, setText, act, busy, err, sentNote, notFound }} clearSent={() => setSentNote(false)} openCopilot={() => setOpen(true)} />
      </main>
      {open && <button type="button" className="veil" aria-label="اقفل مساعد الردود" onClick={() => setOpen(false)} />}
      <aside className={`panel copilot${open ? " open" : ""}`} aria-label="مساعد الردود">
        <Copilot panel={panel} conv={conv} me={thread.me} busy={busy} act={act} onUse={write} onClose={() => setOpen(false)} />
      </aside>
    </>
  );
}

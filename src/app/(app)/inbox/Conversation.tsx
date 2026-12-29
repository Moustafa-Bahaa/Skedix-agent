"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { inbox } from "@/i18n/text/inbox";
import type { Panel } from "@/modules/copilot/panel";
import { cx } from "@/ui/cx";
import { Confirm } from "@/ui/Dialog";
import { request } from "@/ui/request";
import { useAct } from "@/ui/useAct";
import { useToast } from "@/ui/Toast";
import Copilot from "./Copilot";
import s from "./inbox.module.css";
import Thread, { type ThreadProps } from "./Thread";

export type Actions = "done" | "hide" | "redraft" | "spam" | "reopen" | "assign" | "check" | "settle" | "assist" | "send";
/** The answer, or null when it failed: `err` then says why. */
export type Do = <T = unknown>(label: Actions, body: object) => Promise<T | null>;

interface Props extends Pick<ThreadProps, "backHref" | "me" | "team" | "conv" | "messages" | "draft" | "unknownSend" | "asks"> {
  panel: Panel;
  /** Unread up to this inbound message; null when there is nothing new. */
  unreadUpTo: string | null;
}

/**
 * One open conversation: the thread and the copilot beside it. They share the reply box, so
 * a suggestion lands where the person writes, and one place talks to the server.
 */
export default function Conversation({ panel, unreadUpTo, ...thread }: Props) {
  const { conv, draft } = thread;
  const t = useText(inbox);
  const c = useText(common);
  const router = useRouter();
  const say = useToast();
  const { act, busy, err, setErr } = useAct();
  const [text, setText] = useState(draft?.text ?? "");
  const [sent, setSent] = useState(false);
  const [looked, setLooked] = useState<ThreadProps["looked"]>(null);
  const [open, setOpen] = useState(false);
  const [hiding, setHiding] = useState(false);
  const reply = useRef<HTMLTextAreaElement>(null);
  const url = `/api/conversations/${conv.id}`;

  useEffect(() => {
    if (!unreadUpTo) return;
    // Not worth an error on screen: it stays unread, and the next look marks it.
    request(url, { action: "read", upTo: unreadUpTo }).then(() => router.refresh(), () => undefined);
  }, [url, unreadUpTo, router]);

  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  // A new draft makes this component anew. Still here after a while: there is none.
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setErr(t.noDraft), 4_000);
    return () => clearTimeout(timer);
  }, [asked, setErr, t]);

  const run: Do = async <T,>(label: Actions, body: object) => {
    const out = await act<T>(label, url, body, {
      still: label === "assist", done: t.done[label],
      // The platform's own words, often in English, say more than ours here.
      explain: (e) => (label === "send" && e.code === "platform_failed" && e.message ? t.sendFailed(c.platform[conv.platform], e.message) : null),
    });
    if (out === null) return null;
    if (label === "check") {
      const r = out as { settled?: boolean; seen?: boolean };
      setLooked(r.settled === false ? (r.seen ? "seen" : "not_found") : null);
    }
    if (label === "redraft") setAsked((n) => n + 1);
    if (label === "send") {
      setText("");
      setSent(true);
      say("success", (out as { pending?: boolean }).pending ? t.asked : t.sent);
    }
    return out;
  };

  const write = (words?: string) => {
    if (words !== undefined) {
      setText(words);
      setSent(false);
    }
    setErr(null);
    setOpen(false);
    reply.current?.focus();
  };

  return (
    <>
      <section className={s.thread} aria-label={conv.contactName ?? c.noName}>
        <Thread {...thread} {...{ text, busy, err, sent, looked }} reply={reply} run={run} setText={(x) => (setText(x), setSent(false))} openCopilot={() => setOpen(true)} askHide={() => setHiding(true)} />
      </section>
      {open && <button type="button" className={s.veil} aria-label={t.copilot.title} onClick={() => setOpen(false)} />}
      <aside className={cx(s.copilot, open && s.copilotOpen)} aria-label={t.copilot.title}>
        <Copilot panel={panel} conv={conv} me={thread.me} busy={busy} run={run} onUse={write} onClose={() => setOpen(false)} askHide={() => setHiding(true)} />
      </aside>
      <Confirm open={hiding} title={t.hideTitle} confirm={t.hideDo} cancel={c.cancel} onCancel={() => setHiding(false)} onConfirm={() => (setHiding(false), void run("hide", { action: "hide" }))}>
        {t.hideWhat(c.platform[conv.platform])}
      </Confirm>
    </>
  );
}

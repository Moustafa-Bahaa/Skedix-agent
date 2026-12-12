"use client";

import { useState } from "react";
import s from "./home.module.css";

export default function WaitlistForm({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "already">("idle");
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setState("busy");
    setErr(null);
    const res = await fetch("/api/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: f.get("email"), page: f.get("page") || undefined, website: f.get("website") || undefined }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { already?: boolean; error?: string };
    if (!res?.ok) {
      setState("idle");
      setErr(body?.error ?? "حصلت مشكلة، جرّب تاني");
      return;
    }
    setState(body.already ? "already" : "done");
  }

  if (state === "done" || state === "already") {
    return (
      <p className={s.thanks} role="status">
        {state === "done" ? "تمام، اسمك في القايمة. أول ما الاشتراكات تفتح هنبعتلك على الإيميل ده." : "الإيميل ده في القايمة من قبل كده. هنبعتلك أول ما نفتح."}
      </p>
    );
  }

  return (
    <form className={s.form} onSubmit={submit} aria-describedby={`${id}-note`}>
      <div className={s.fields}>
        <label className={s.field}>
          <span>إيميلك</span>
          <input name="email" type="email" required autoComplete="email" dir="ltr" placeholder="you@example.com" />
        </label>
        <label className={s.field}>
          <span>لينك صفحتك، لو حابب</span>
          <input name="page" type="text" dir="ltr" placeholder="instagram.com/yourbrand" />
        </label>
        <input name="website" type="text" tabIndex={-1} autoComplete="off" className={s.hp} aria-hidden="true" />
      </div>
      <button className={s.cta} type="submit" disabled={state === "busy"}>
        {state === "busy" ? "بنسجل…" : "عايز أجربه أول ما ينزل"}
      </button>
      {err && (
        <p className={s.err} role="alert">
          {err}
        </p>
      )}
      <p id={`${id}-note`} className={s.note}>
        مش هنبعتلك حاجة غير رسالة واحدة لما الاشتراكات تفتح.
      </p>
    </form>
  );
}

"use client";

import { useState } from "react";
import { useLocale, useText } from "@/i18n/client";
import { errorText } from "@/i18n/text/errors";
import { site } from "@/i18n/text/site";
import { request, type RequestError } from "@/ui/request";
import s from "./home.module.css";

export default function WaitlistForm({ id }: { id: string }) {
  const t = useText(site).form;
  const locale = useLocale();
  const [state, setState] = useState<"idle" | "busy" | "done" | "already">("idle");
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state === "busy") return;
    const f = new FormData(e.currentTarget);
    setState("busy");
    setErr(null);
    try {
      const r = await request<{ already?: boolean }>("/api/waitlist", { email: f.get("email"), page: f.get("page") || undefined, website: f.get("website") || undefined });
      setState(r.already ? "already" : "done");
    } catch (x) {
      setState("idle");
      setErr(errorText(locale, x as RequestError));
    }
  }

  if (state === "done" || state === "already") {
    return (
      <p className={s.thanks} role="status">
        {t[state]}
      </p>
    );
  }
  return (
    <form className={s.form} onSubmit={submit} aria-describedby={`${id}-note`}>
      <div className={s.fields}>
        <label className={s.field}>
          <span>{t.email}</span>
          <input name="email" type="email" required autoComplete="email" dir="ltr" placeholder="you@example.com" />
        </label>
        <label className={s.field}>
          <span>{t.page}</span>
          <input name="page" type="text" dir="ltr" placeholder="instagram.com/yourbrand" />
        </label>
        <input name="website" type="text" tabIndex={-1} autoComplete="off" className={s.hp} aria-hidden="true" />
      </div>
      <button className={s.cta} type="submit" disabled={state === "busy"}>
        {state === "busy" ? t.working : t.submit}
      </button>
      {err && (
        <p className={s.err} role="alert">
          {err}
        </p>
      )}
      <p id={`${id}-note`} className={s.note}>
        {t.note}
      </p>
    </form>
  );
}

"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { auth } from "@/i18n/text/auth";
import { browserClient } from "@/lib/supabase/browser";
import { Button } from "@/ui/Button";
import { Check, Input } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import s from "./auth.module.css";

type Reason = keyof (typeof auth)["ar"]["errors"];

/** Supabase says why with a code; older versions only in words. */
function reasonOf(e: { code?: string; message?: string; status?: number; name?: string }): Reason {
  const m = e.message ?? "";
  if (e.code === "invalid_credentials" || m.includes("Invalid login")) return "credentials";
  if (e.code === "user_already_exists" || e.code === "email_exists" || m.includes("registered")) return "exists";
  if (e.code === "email_not_confirmed" || m.includes("not confirmed")) return "unconfirmed";
  if (e.code === "weak_password") return "weak";
  if (e.status === 429 || e.code?.startsWith("over_")) return "often";
  if (e.name === "AuthRetryableFetchError" || /fetch|network/i.test(m)) return "network";
  return "other";
}

/** Email and password, or Google. */
export default function AuthForm({ mode, next }: { mode: "login" | "signup"; next: string }) {
  const t = useText(auth);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [err, setErr] = useState<Reason | null>(null);
  const [sent, setSent] = useState(false);
  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  /** `work` answers true when it is leaving the page: the button then stays busy until it has. */
  async function run(which: "email" | "google", work: () => Promise<boolean>) {
    setBusy(which);
    setErr(null);
    setSent(false);
    try {
      if (await work()) return;
    } catch (e) {
      setErr(reasonOf(e as Error));
    }
    setBusy(null);
  }

  const withEmail = () =>
    run("email", async () => {
      const sb = browserClient();
      if (mode === "login") {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        window.location.assign(next);
        return true;
      }
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: callback() } });
      if (error) throw error;
      if (data.session) window.location.assign("/onboarding");
      else setSent(true);
      return Boolean(data.session);
    });
  const withGoogle = () =>
    run("google", async () => {
      const { error } = await browserClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback() } });
      if (error) throw error;
      return true;
    });

  return (
    <form className={s.form} onSubmit={(e) => (e.preventDefault(), void withEmail())}>
      <Button wide busy={busy === "google"} disabled={busy !== null} onClick={withGoogle}>
        {t[mode].google}
      </Button>
      <div className={s.or}>{t.or}</div>
      <Input label={t.email} type="email" dir="ltr" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <Input label={t.password} hint={mode === "signup" ? t.passwordHint : undefined} type={seen ? "text" : "password"} dir="ltr" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
      <Check checked={seen} onChange={(e) => setSeen(e.target.checked)}>
        {t.show}
      </Check>
      {err && <Notice tone="error">{t.errors[err]}</Notice>}
      {sent && <Notice tone="success">{t.sent}</Notice>}
      <Button type="submit" tone="primary" wide busy={busy === "email"} disabled={busy !== null}>
        {busy === "email" ? t.working : t[mode].submit}
      </Button>
    </form>
  );
}

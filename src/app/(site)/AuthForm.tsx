"use client";

import { useState } from "react";
import { browserClient } from "@/lib/supabase/browser";

/** Email + password sign in / sign up, and Google. */
export default function AuthForm({ mode, next }: { mode: "login" | "signup"; next: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "bad" | "ok"; text: string } | null>(null);
  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const sb = browserClient();
    try {
      if (mode === "login") {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        window.location.assign(next);
      } else {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: callback() } });
        if (error) throw error;
        if (data.session) window.location.assign("/onboarding");
        else setMsg({ kind: "ok", text: "بعتنالك إيميل تأكيد. افتح اللينك اللي فيه وهتدخل على طول." });
      }
    } catch (err) {
      const m = (err as Error).message;
      setMsg({
        kind: "bad",
        text: m.includes("Invalid login") ? "الإيميل أو الباسورد مش صح." : m.includes("registered") ? "الإيميل ده عنده حساب، سجّل دخول." : m,
      });
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setBusy(true);
    const { error } = await browserClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback() } });
    if (error) {
      setMsg({ kind: "bad", text: error.message });
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <button type="button" className="btn" onClick={google} disabled={busy}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 12h8" />
        </svg>
        {mode === "login" ? "ادخل بحساب جوجل" : "اعمل حساب بجوجل"}
      </button>
      <div className="or">أو بالإيميل</div>
      <label className="field">
        <span>الإيميل</span>
        <input className="input ltr" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        <span>الباسورد</span>
        <input
          className="input ltr"
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          minLength={8}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {mode === "signup" && <small>8 حروف على الأقل.</small>}
      </label>
      {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
      <button className="btn primary" disabled={busy}>
        {mode === "login" ? "ادخل" : "اعمل حساب"}
      </button>
    </form>
  );
}

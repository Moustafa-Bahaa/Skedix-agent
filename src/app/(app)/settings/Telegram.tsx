"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function Telegram({ ready, connected, canEdit }: { ready: boolean; connected: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setErr(null);
    // Points the bot at this app first; safe to repeat.
    await fetch("/api/telegram/setup", { method: "POST" }).catch(() => {});
    const res = await fetch("/api/telegram/link", { method: "POST" });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(json.error ?? "حصل خطأ");
    window.open(json.url, "_blank", "noopener");
  }

  async function stop() {
    setBusy(true);
    await fetch("/api/telegram/link", { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  return (
    <section className="section" aria-labelledby="tg-title">
      <div className="row">
        <div>
          <h2 id="tg-title">تنبيهات تليجرام</h2>
          <p className="muted">أول ما ييجي طلب شغل أو شكوى، هيوصلك تنبيه على تليجرام. مجاني.</p>
        </div>
        {canEdit && ready && (
          <div className="row spacer">
            {connected ? (
              <>
                <span className="tag question">متوصل</span>
                <button className="btn small" disabled={busy} onClick={stop}>
                  وقّف التنبيهات
                </button>
              </>
            ) : (
              <button className="btn" disabled={busy} onClick={connect}>
                اربط تليجرام
              </button>
            )}
          </div>
        )}
      </div>
      {!ready && <p className="muted">بوت تليجرام لسه متظبطش على السيرفر.</p>}
      {connected === false && ready && canEdit && (
        <p className="muted">هيفتحلك البوت، دوس Start، وبعدها حدّث الصفحة.</p>
      )}
      {err && <div className="notice bad">{err}</div>}
    </section>
  );
}

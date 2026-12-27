"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { dateTime } from "../format";

interface Ch {
  id: string;
  platform: "facebook" | "instagram";
  name: string;
  username: string | null;
  status: string;
  error: string | null;
  syncedAt: string | null;
}

export default function Channels({ channels, canEdit }: { channels: Ch[]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function disconnect(id: string) {
    if (!window.confirm("متأكد؟ الكومنتات والرسايل الجديدة من الحساب ده مش هتوصل، والقديمة هتفضل موجودة.")) return;
    setBusy(id);
    await fetch(`/api/channels/${id}`, { method: "DELETE" });
    setBusy(null);
    router.refresh();
  }

  return (
    <section className="section" id="channels" aria-labelledby="ch-title">
      <div className="row">
        <div>
          <h2 id="ch-title">الحسابات المربوطة</h2>
          <p className="muted">بتربط صفحة فيسبوك، وحساب إنستجرام البيزنس المربوط بيها بيتربط معاها لوحده.</p>
        </div>
        {canEdit && (
          <a className="btn primary spacer" href="/api/channels/connect">
            {channels.length ? "اربط صفحات تانية" : "اربط صفحة فيسبوك"}
          </a>
        )}
      </div>
      {channels.length ? (
        <div className="stack" style={{ gap: 8 }}>
          {channels.map((c) => (
            <div key={c.id} className="row" style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 12 }}>
              <span className={`tag ${c.platform === "facebook" ? "fb" : "ig"}`}>{c.platform === "facebook" ? "فيسبوك" : "إنستجرام"}</span>
              <span style={{ fontWeight: 500 }}>{c.platform === "instagram" && c.username ? `@${c.username}` : c.name}</span>
              {(c.status === "error" || (c.status === "active" && c.error)) && (
                <span className="tag error" title={c.error ?? undefined}>
                  محتاج يتربط تاني
                </span>
              )}
              {c.status === "active" && !c.error && <span className="muted">{c.syncedAt ? `اتقرا لحد ${dateTime(c.syncedAt)}` : "لسه ما اتقراش"}</span>}
              {canEdit && (
                <button className="btn small quiet spacer" disabled={busy === c.id} onClick={() => disconnect(c.id)}>
                  افصل
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">لسه مفيش حسابات مربوطة.</p>
      )}
      <p className="muted">واتساب وتيك توك قريبًا.</p>
    </section>
  );
}

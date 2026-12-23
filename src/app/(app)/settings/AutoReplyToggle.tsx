"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Turns the agent's own replies (praise and FAQs it is sure about) on or off. */
export default function AutoReplyToggle({ enabled, canEdit }: { enabled: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);

  async function toggle(next: boolean) {
    setOn(next);
    setBusy(true);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autoReplyEnabled: next }),
    });
    setBusy(false);
    if (!res.ok) setOn(!next);
    router.refresh();
  }

  return (
    <section className="section setting-row" aria-labelledby="auto-title">
      <div>
        <h2 id="auto-title">رد المساعد لوحده</h2>
        <p className="muted">لما يكون شغال، المساعد بيرد لوحده على المدح والأسئلة المتكررة بس، ولما يكون متأكد. الكلام اللي بيتبعت هو إجاباتك وردود المدح اللي كتبتها، مش كلام من عنده. أي حاجة تانية بتستنى موافقتك.</p>
      </div>
      <label className="switch">
        <input type="checkbox" role="switch" checked={on} disabled={!canEdit || busy} onChange={(e) => toggle(e.target.checked)} />
        <span className="track" aria-hidden="true" />
        <span>{on ? "شغال" : "مقفول"}</span>
      </label>
    </section>
  );
}

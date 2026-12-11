"use client";

import { useState } from "react";

const toSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export default function WorkspaceForm() {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, slug }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(json.error ?? "حصل خطأ، جرب تاني");
      setBusy(false);
      return;
    }
    window.location.assign("/settings?welcome=1");
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label className="field">
        <span>اسم البراند</span>
        <input
          className="input"
          required
          minLength={2}
          maxLength={60}
          value={name}
          placeholder="مثلًا: BBCode"
          onChange={(e) => {
            setName(e.target.value);
            if (!touched) setSlug(toSlug(e.target.value));
          }}
        />
      </label>
      <label className="field">
        <span>اسم مختصر بالإنجليزي</span>
        <input
          className="input ltr"
          required
          pattern="[a-z0-9-]{2,40}"
          value={slug}
          placeholder="bbcode"
          onChange={(e) => {
            setTouched(true);
            setSlug(toSlug(e.target.value));
          }}
        />
        <small>حروف صغيرة وأرقام وشرطة. بيتستخدم جوه النظام بس.</small>
      </label>
      {err && <div className="notice bad">{err}</div>}
      <button className="btn primary" disabled={busy}>
        {busy ? "بنجهزها..." : "اعمل مساحة الشغل"}
      </button>
    </form>
  );
}

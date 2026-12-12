"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

interface Rules {
  words: string[];
  links: boolean;
  allowedLinks: string[];
  useAi: boolean;
}

/** The owner decides what counts as spam. Nothing is closed as spam unless a rule here says so. */
export default function SpamRules({ rules, canEdit }: { rules: Rules; canEdit: boolean }) {
  const router = useRouter();
  const [words, setWords] = useState(rules.words.join("\n"));
  const [links, setLinks] = useState(rules.links);
  const [allowed, setAllowed] = useState(rules.allowedLinks.join("\n"));
  const [useAi, setUseAi] = useState(rules.useAi);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ brand: { spam: { words: lines(words), links, allowedLinks: lines(allowed), useAi } } }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: "اتحفظ. القواعد بتشتغل على الكومنتات الجديدة." } : { ok: false, text: json.error ?? "ماتحفظش، جرّب تاني" });
    if (res.ok) router.refresh();
  }

  return (
    <form className="section" id="spam" onSubmit={save}>
      <div>
        <h2>السبام</h2>
        <p className="muted">
          إنت اللي بتحدد إيه السبام. أي كومنت بيتقفل كسبام بقاعدة من هنا بيروح «اتقفلت»، وتقدر ترجّعه بضغطة لو اتقفل غلط. ومن أي محادثة تقدر تعلّمها سبام بنفسك.
        </p>
      </div>
      <div className="grid2">
        <label className="field">
          <span>كلمات السبام</span>
          <textarea className="input" rows={5} value={words} onChange={(e) => setWords(e.target.value)} disabled={!canEdit} placeholder={"اربح\nفلوس من البيت\ncrypto"} />
          <small>كل كلمة أو جملة في سطر. أي كومنت فيه واحدة منهم بيتقفل كسبام.</small>
        </label>
        <div className="stack" style={{ gap: 14 }}>
          <label className="check">
            <input type="checkbox" checked={links} onChange={(e) => setLinks(e.target.checked)} disabled={!canEdit} />
            <span>الكومنتات اللي فيها لينك أو رقم تليفون سبام</span>
          </label>
          {links && (
            <label className="field">
              <span>لينكات مسموح بيها</span>
              <textarea className="input ltr" rows={3} value={allowed} onChange={(e) => setAllowed(e.target.value)} disabled={!canEdit} placeholder="idroid.run" />
              <small>لينكاتك إنت. الكومنت اللي فيه لينك منهم مش بيتحسب سبام.</small>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} disabled={!canEdit} />
            <span>سيب المساعد يقفل اللي متأكد إنه سبام. لو مقفول، اللي بيشك فيه بيستناك ومكتوب عليه «ممكن سبام».</span>
          </label>
        </div>
      </div>
      {canEdit && (
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? "بيتحفظ…" : "احفظ"}
          </button>
          {msg && <span className={msg.ok ? "muted" : "error-text"}>{msg.text}</span>}
        </div>
      )}
    </form>
  );
}

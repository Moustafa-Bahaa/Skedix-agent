"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Faq {
  id: string;
  question: string;
  examples: string[];
  answer: string;
}

interface Brand {
  description: string;
  audience: string;
  language: string;
  voice: string[];
  sampleCaptions: string[];
  bannedWords: string[];
  praiseReplies: string[];
  defaultHashtags: string[];
  emojiPolicy: string;
  faqs: Faq[];
}

const toLines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const CAPTION_SPLIT = /\n\s*---\s*\n/;

/** How the brand talks, and the answers to its common questions. */
export default function BrandForm({ brand, canEdit }: { brand: Brand; canEdit: boolean }) {
  const router = useRouter();
  const [b, setB] = useState({
    description: brand.description,
    audience: brand.audience,
    language: brand.language,
    voice: brand.voice.join("\n"),
    sampleCaptions: brand.sampleCaptions.join("\n---\n"),
    bannedWords: brand.bannedWords.join("\n"),
    praiseReplies: brand.praiseReplies.join("\n"),
    defaultHashtags: brand.defaultHashtags.join(" "),
    emojiPolicy: brand.emojiPolicy,
  });
  const [faqs, setFaqs] = useState<Faq[]>(brand.faqs);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);

  const set = (k: keyof typeof b) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setB({ ...b, [k]: e.target.value });

  async function save(body: object) {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ kind: "bad", text: json.error ?? "ماتحفظش، جرب تاني" });
    setMsg({ kind: "ok", text: "اتحفظ." });
    router.refresh();
  }

  function saveBrand(e: React.FormEvent) {
    e.preventDefault();
    save({
      brand: {
        description: b.description,
        audience: b.audience,
        language: b.language,
        voice: toLines(b.voice),
        sampleCaptions: b.sampleCaptions.split(CAPTION_SPLIT).map((x) => x.trim()).filter(Boolean),
        bannedWords: toLines(b.bannedWords),
        praiseReplies: toLines(b.praiseReplies),
        defaultHashtags: b.defaultHashtags.split(/\s+/).filter(Boolean),
        emojiPolicy: b.emojiPolicy,
        faqs: faqs
          .filter((f) => f.question.trim() && f.answer.trim())
          .map((f) => ({ ...f, examples: f.examples.map((x) => x.trim()).filter(Boolean) })),
      },
    });
  }

  return (
    <>
      <form className="section" aria-labelledby="brand-title" onSubmit={saveBrand}>
        <div>
          <h2 id="brand-title">طريقة كلام البراند</h2>
          <p className="muted">المساعد بيكتب الردود والكابشن من الكلام ده. كل ما يبقى أدق، الردود تطلع شبهك أكتر.</p>
        </div>
        <div className="grid2">
          <label className="field">
            <span>البراند بيقدم إيه</span>
            <textarea className="input" value={b.description} onChange={set("description")} disabled={!canEdit} />
          </label>
          <label className="field">
            <span>مين الجمهور</span>
            <textarea className="input" value={b.audience} onChange={set("audience")} disabled={!canEdit} />
          </label>
        </div>
        <div className="grid2">
          <label className="field">
            <span>أسلوب الكلام</span>
            <textarea className="input" value={b.voice} onChange={set("voice")} disabled={!canEdit} />
            <small>كل قاعدة في سطر. مثلًا: جمل قصيرة، من غير رسمية.</small>
          </label>
          <label className="field">
            <span>كلمات ممنوعة</span>
            <textarea className="input" value={b.bannedWords} onChange={set("bannedWords")} disabled={!canEdit} />
            <small>كل كلمة في سطر. أي رد فيه كلمة منهم مش هيتبعت تلقائي.</small>
          </label>
        </div>
        <div className="grid2">
          <label className="field">
            <span>اللغة</span>
            <input className="input" value={b.language} onChange={set("language")} disabled={!canEdit} />
          </label>
          <label className="field">
            <span>الإيموجي</span>
            <input className="input" value={b.emojiPolicy} onChange={set("emojiPolicy")} disabled={!canEdit} />
          </label>
        </div>
        <label className="field">
          <span>ردود المدح الجاهزة</span>
          <textarea className="input" value={b.praiseReplies} onChange={set("praiseReplies")} disabled={!canEdit} />
          <small>كل رد في سطر. الرد التلقائي على المدح بيختار واحد منهم زي ما هو، و{"{name}"} بتتبدل باسم الشخص. لو سبتها فاضية، المدح هيستنى موافقتك.</small>
        </label>
        <label className="field">
          <span>هاشتاجات ثابتة</span>
          <input className="input ltr" value={b.defaultHashtags} onChange={set("defaultHashtags")} disabled={!canEdit} />
        </label>
        <label className="field">
          <span>أمثلة من كابشنات حقيقية</span>
          <textarea className="input" style={{ minHeight: 140 }} value={b.sampleCaptions} onChange={set("sampleCaptions")} disabled={!canEdit} />
          <small>افصل بين كل كابشن والتاني بسطر فيه --- بس.</small>
        </label>

        <div className="stack">
          <div className="row">
            <h3>الأسئلة المتكررة</h3>
            {canEdit && (
              <button
                type="button"
                className="btn small spacer"
                onClick={() => setFaqs([...faqs, { id: `faq-${Date.now().toString(36)}`, question: "", examples: [], answer: "" }])}
              >
                ضيف سؤال
              </button>
            )}
          </div>
          <p className="muted">لما حد يسأل سؤال من دول، الرد التلقائي بيبعت الإجابة زي ما كتبتها بالحرف. ولو الرد مستني موافقتك، المساعد بيقترح صياغة مناسبة للشخص.</p>
          {faqs.map((f, i) => (
            <fieldset key={f.id} className="stack" style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14, margin: 0 }}>
              <legend className="sr">سؤال {i + 1}</legend>
              <label className="field">
                <span>السؤال</span>
                <input
                  className="input"
                  value={f.question}
                  disabled={!canEdit}
                  onChange={(e) => setFaqs(faqs.map((x) => (x.id === f.id ? { ...x, question: e.target.value } : x)))}
                />
              </label>
              <label className="field">
                <span>بيتسأل بطرق تانية زي</span>
                <input
                  className="input"
                  value={f.examples.join("، ")}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setFaqs(faqs.map((x) => (x.id === f.id ? { ...x, examples: e.target.value.split(/[،,]/) } : x)))
                  }
                />
                <small>افصل بينهم بفاصلة.</small>
              </label>
              <label className="field">
                <span>الإجابة</span>
                <textarea
                  className="input"
                  value={f.answer}
                  disabled={!canEdit}
                  onChange={(e) => setFaqs(faqs.map((x) => (x.id === f.id ? { ...x, answer: e.target.value } : x)))}
                />
              </label>
              {canEdit && (
                <button type="button" className="btn small quiet danger" style={{ alignSelf: "flex-start" }} onClick={() => setFaqs(faqs.filter((x) => x.id !== f.id))}>
                  امسح السؤال
                </button>
              )}
            </fieldset>
          ))}
        </div>

        {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
        {canEdit && (
          <div className="row">
            <button className="btn primary" disabled={busy}>
              {busy ? "بيتحفظ..." : "احفظ"}
            </button>
          </div>
        )}
      </form>

    </>
  );
}

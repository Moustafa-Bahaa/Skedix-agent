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
  defaultHashtags: string[];
  emojiPolicy: string;
  faqs: Faq[];
  skip: { noWords: boolean; keywords: string[]; waitMinutes: number };
}

const toLines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const CAPTION_SPLIT = /\n\s*---\s*\n/;

export default function BrandForm({
  brand,
  autoReply,
  canEdit,
  slug,
}: {
  brand: Brand;
  autoReply: boolean;
  canEdit: boolean;
  slug: string;
}) {
  const router = useRouter();
  const [b, setB] = useState({
    description: brand.description,
    audience: brand.audience,
    language: brand.language,
    voice: brand.voice.join("\n"),
    sampleCaptions: brand.sampleCaptions.join("\n---\n"),
    bannedWords: brand.bannedWords.join("\n"),
    defaultHashtags: brand.defaultHashtags.join(" "),
    emojiPolicy: brand.emojiPolicy,
    skipKeywords: brand.skip.keywords.join("\n"),
  });
  const [noWords, setNoWords] = useState(brand.skip.noWords);
  const [faqs, setFaqs] = useState<Faq[]>(brand.faqs);
  const [auto, setAuto] = useState(autoReply);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);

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
        defaultHashtags: b.defaultHashtags.split(/\s+/).filter(Boolean),
        emojiPolicy: b.emojiPolicy,
        skip: { noWords, keywords: toLines(b.skipKeywords), waitMinutes: brand.skip.waitMinutes },
        faqs: faqs
          .filter((f) => f.question.trim() && f.answer.trim())
          .map((f) => ({ ...f, examples: f.examples.map((x) => x.trim()).filter(Boolean) })),
      },
    });
  }

  async function importOld() {
    setImportMsg("بننقل...");
    const res = await fetch("/api/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ brandId: slug }),
    });
    const json = await res.json().catch(() => ({}));
    setImportMsg(res.ok ? `اتنقل ${json.imported} كومنت.` : (json.error ?? "حصل خطأ"));
    if (res.ok) router.refresh();
  }

  const disabled = !canEdit || busy;

  return (
    <>
      <section className="section" aria-labelledby="auto-title">
        <div className="row">
          <div style={{ flex: "1 1 320px" }}>
            <h2 id="auto-title">الرد التلقائي</h2>
            <p className="muted">
              لما يكون شغال، المساعد بيرد لوحده على المدح والأسئلة المتكررة بس، ولما يكون متأكد من الرد. أي حاجة تانية بتستنى موافقتك.
            </p>
          </div>
          <label className="row spacer" style={{ cursor: canEdit ? "pointer" : "default" }}>
            <input
              type="checkbox"
              checked={auto}
              disabled={disabled}
              onChange={(e) => {
                setAuto(e.target.checked);
                save({ autoReplyEnabled: e.target.checked });
              }}
              style={{ width: 20, height: 20, accentColor: "var(--brand)" }}
            />
            <span>{auto ? "شغال" : "مقفول، كل رد بيستنى موافقتك"}</span>
          </label>
        </div>
      </section>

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
        <div className="stack" style={{ gap: 10 }}>
          <h3>أوتوميشن Business Suite والكومنتات الفاضية</h3>
          <p className="muted" style={{ margin: 0 }}>
            لو عندك أوتوميشن في Business Suite بيرد على كلمات معينة، اكتبها هنا. أي كومنت فيه كلمة منهم بيستنى رد الأوتوميشن {brand.skip.waitMinutes} دقايق: لو
            الأوتوميشن رد، بيتقفل هنا لوحده. ولو مردش، Skedix بيرد عليه بالرد السريع أو بيجهزلك رد.
          </p>
          <label className="check">
            <input type="checkbox" checked={noWords} onChange={(e) => setNoWords(e.target.checked)} disabled={!canEdit} />
            <span>الكومنتات اللي مفيهاش كلام خالص، زي «1» أو «❤️» أو «🔥🔥»</span>
          </label>
          <label className="field">
            <span>الكلمات اللي أوتوميشن Business Suite بيرد عليها</span>
            <textarea className="input" rows={3} value={b.skipKeywords} onChange={set("skipKeywords")} disabled={!canEdit} placeholder={"لينك\nعايز اللينك"} />
            <small>كل كلمة في سطر. زي Business Suite بالظبط: يكفي إن الكومنت فيه الكلمة دي.</small>
          </label>
        </div>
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
          <p className="muted">لما حد يسأل سؤال من دول، المساعد بيرد بالإجابة اللي كتبتها، بصياغة مناسبة للشخص.</p>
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

      {canEdit && (
        <section className="section" aria-labelledby="import-title">
          <h2 id="import-title">الكومنتات من النسخة الأولى</h2>
          <p className="muted">
            لو كنت مستخدم النسخة الأولى من المساعد للبراند ده، تقدر تنقل كومنتاتها القديمة هنا. لازم تربط الصفحة الأول.
          </p>
          <div className="row">
            <button type="button" className="btn" onClick={importOld}>
              انقل الكومنتات القديمة
            </button>
            {importMsg && <span className="muted">{importMsg}</span>}
          </div>
        </section>
      )}
    </>
  );
}

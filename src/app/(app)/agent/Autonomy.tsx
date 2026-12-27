"use client";

import { useState } from "react";
import type { CommentCategory } from "@/modules/conversations/rules";
import { CATEGORY_LABEL } from "@/modules/conversations/rules";
import type { Autonomy as Level, CustomRule, OPTIONAL_RULES, PolicySettings } from "@/modules/policy/settings";
import { useAct } from "@/ui/useAct";

type Optional = (typeof OPTIONAL_RULES)[number];

const LEVELS: { id: Exclude<Level, "autonomous">; label: string; what: string }[] = [
  { id: "suggest_only", label: "بيقترح بس", what: "بيقرا كل رسالة ويجهز الرد، ومفيش حاجة بتتبعت غير لما توافق." },
  { id: "semi_autonomous", label: "بيرد على السهل", what: "بيرد لوحده على المدح والأسئلة المتكررة لما يكون متأكد، وبالكلام اللي كتبته إنت بالحرف. الباقي بيستنى موافقتك." },
];

const CARE: Record<Optional, string> = {
  complaint: "الشكاوى تتحول ليا على طول",
  job_request: "طلبات الشغل تتحول ليا على طول",
  hostile: "الكلام الحاد يتحول ليا على طول",
  commitment: "أي كلام عن فلوس أو مواعيد أو وعد يستنى موافقتي",
  business_fact: "أي سؤال عن سعر أو توفر أو ضمان يستنى موافقتي",
  praise_question: "المدح اللي جواه سؤال يستنى موافقتي",
};
const RISKS = [
  { id: "low", label: "ردود بسيطة" },
  { id: "medium", label: "ردود من صياغة المساعد" },
  { id: "high", label: "شكاوى وفلوس ومواضيع حساسة" },
] as const;

/** How far the agent may go, and who decides on the rest. Saved together through /api/policy. */
export default function Autonomy({ level: saved, settings: stored, canEdit }: { level: Level; settings: PolicySettings; canEdit: boolean }) {
  const { act, busy, err } = useAct();
  const [level, setLevel] = useState<Level>(saved);
  const [s, setS] = useState(stored);
  const [base, setBase] = useState({ level: saved, s: stored });
  const [done, setDone] = useState(false);
  const [name, setName] = useState("");
  const [words, setWords] = useState("");
  const [category, setCategory] = useState<CommentCategory | "">("");
  const off = !canEdit || busy !== null;
  const dirty = level !== base.level || JSON.stringify(s) !== JSON.stringify(base.s);
  const change = (patch: Partial<PolicySettings>) => {
    setS({ ...s, ...patch });
    setDone(false);
  };

  async function save() {
    if (!(await act("save", "/api/policy", { autonomy: level, settings: s }, { method: "PUT" }))) return;
    setBase({ level, s });
    setDone(true);
  }

  function addRule() {
    const list = words.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean);
    const rule: CustomRule = {
      id: `r-${Date.now().toString(36)}`, name: name.trim(), effect: "require_approval",
      when: { ...(list.length ? { words: list } : {}), ...(category ? { categories: [category] } : {}) },
    };
    change({ rules: [...s.rules, rule] });
    setName("");
    setWords("");
    setCategory("");
  }

  const describe = (r: CustomRule) =>
    [
      r.when.words && `فيها: ${r.when.words.join("، ")}`,
      r.when.categories && `نوعها: ${r.when.categories.map((c) => CATEGORY_LABEL[c]).join("، ")}`,
      r.when.platforms && `على: ${r.when.platforms.join("، ")}`,
      r.when.kinds && (r.when.kinds.includes("message") ? "رسايل خاصة" : "كومنتات"),
      r.when.confidenceBelow !== undefined && `التأكد أقل من ${Math.round(r.when.confidenceBelow * 100)}٪`,
    ].filter(Boolean).join("، ");

  return (
    <>
      <section className="section" aria-labelledby="au-level">
        <h2 id="au-level">بيشتغل لوحده لحد فين</h2>
        <div className="choices" role="radiogroup" aria-labelledby="au-level">
          {LEVELS.map((l) => (
            <label key={l.id} className={level === l.id ? "on" : ""}>
              <input type="radio" name="level" checked={level === l.id} disabled={off} onChange={() => (setLevel(l.id), setDone(false))} />
              <span>
                <b>{l.label}</b>
                <span className="muted">{l.what}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="au-care">
        <div>
          <h2 id="au-care">إمتى لازم يرجعلك</h2>
          <p className="muted">الإعدادات دي بتفرق لما يكون «بيرد على السهل». السبام وإخفاء الكومنتات والمواضيع الممنوعة بيرجعوا ليك دايمًا.</p>
        </div>
        <div className="stack" style={{ gap: 10 }}>
          {(Object.keys(CARE) as Optional[]).map((id) => (
            <label key={id} className="check">
              <input type="checkbox" checked={!s.off.includes(id)} disabled={off} onChange={(e) => change({ off: e.target.checked ? s.off.filter((x) => x !== id) : [...s.off, id] })} />
              <span>{CARE[id]}</span>
            </label>
          ))}
        </div>
        <h3>قواعد من عندك</h3>
        {s.rules.length > 0 && (
          <ul className="lines">
            {s.rules.map((r) => (
              <li key={r.id}>
                <span style={{ fontWeight: 500 }}>{r.name}</span>
                <span className="muted">{describe(r)}</span>
                <span className="tag">{r.effect === "escalate" ? "تتحول ليك" : "تستنى موافقتك"}</span>
                {canEdit && (
                  <button type="button" className="btn small quiet danger spacer" disabled={off} onClick={() => change({ rules: s.rules.filter((x) => x.id !== r.id) })}>
                    امسح
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <div className="inline-form">
            <label className="field">
              <span>اسم القاعدة</span>
              <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="مثلًا: أي كلام عن الشحن" />
            </label>
            <label className="field">
              <span>لو فيها كلمة من دول</span>
              <input className="input" value={words} onChange={(e) => setWords(e.target.value)} placeholder="شحن، توصيل" />
            </label>
            <label className="field">
              <span>أو نوعها</span>
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value as CommentCategory | "")}>
                <option value="">أي نوع</option>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn" disabled={off || !name.trim() || (!words.trim() && !category)} onClick={addRule}>
              ضيف القاعدة
            </button>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="au-who">
        <h2 id="au-who">مين يوافق</h2>
        <div className="grid2">
          {RISKS.map((r) => (
            <label key={r.id} className="field">
              <span>{r.label}</span>
              <select className="input" value={s.approvers[r.id]} disabled={off} onChange={(e) => change({ approvers: { ...s.approvers, [r.id]: e.target.value as "member" | "admin" } })}>
                <option value="member">أي حد في الفريق</option>
                <option value="admin">صاحب المساحة والأدمن بس</option>
              </select>
            </label>
          ))}
          <label className="field">
            <span>الموافقة تفضل متاحة كام ساعة</span>
            <input className="input" type="number" min={1} max={720} value={s.approvalHours} disabled={off} onChange={(e) => change({ approvalHours: Math.min(720, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
            <small>الرسايل الخاصة آخرها 24 ساعة، لأن ميتا مش بتسمح بأكتر.</small>
          </label>
        </div>
      </section>

      {err && <div className="notice bad" role="alert">{err}</div>}
      {canEdit ? (
        <div className="save-bar">
          <button type="button" className="btn primary" disabled={off || !dirty} onClick={save}>
            {busy ? "بيتحفظ..." : "احفظ"}
          </button>
          <span className="muted" role="status">{dirty ? "فيه تعديلات لسه ماتحفظتش" : done ? "اتحفظ." : ""}</span>
        </div>
      ) : (
        <p className="muted">الإعدادات دي بيعدلها صاحب المساحة أو أدمن.</p>
      )}
    </>
  );
}

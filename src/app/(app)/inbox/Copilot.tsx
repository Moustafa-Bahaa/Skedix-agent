"use client";

import Link from "next/link";
import { useState } from "react";
import type { AssistResult } from "@/modules/copilot/assist";
import type { Panel } from "@/modules/copilot/panel";
import type { Act } from "@/modules/conversations/advice";
import type { Sentiment } from "@/modules/conversations/classification";
import { explain } from "@/modules/policy/explain";
import { dateTime, num, percent } from "../format";
import { useText } from "@/i18n/client";
import { advice as adviceWords$ } from "@/i18n/text/advice";
import { RiskTag } from "../ui";
import { CATEGORY, timeAgo } from "./labels";
import type { ThreadProps } from "./Thread";

export interface CopilotProps {
  panel: Panel;
  conv: ThreadProps["conv"];
  me: string;
  busy: string | null;
  act: ThreadProps["act"];
  /** Puts words in the reply box. */
  onUse: (text: string) => void;
  onClose: () => void;
}

const SENTIMENT: Record<Sentiment, string> = { positive: "إيجابية", neutral: "عادية", negative: "سلبية" };
const KIND: Record<string, string> = { faq: "سؤال متكرر", product: "منتج", pricing: "سعر", policy: "سياسة", question: "سؤال وإجابة", document: "مستند", guideline: "إرشاد", note: "ملاحظة" };

/** What each suggested step does here. "send" only points at the reply box: a person presses it there. */
const STEP: Record<Act, { label: string; body?: object; href?: string }> = {
  send: { label: "روح للمسودة" },
  redraft: { label: "اكتب مسودة", body: { action: "redraft" } },
  assign_me: { label: "أنا هتابعها" },
  spam: { label: "علّمها سبام", body: { action: "spam" } },
  hide: { label: "اخفيها من المنصة", body: { action: "hide" } },
  done: { label: "خلصت منها", body: { action: "done" } },
  settle: { label: "دوّر على الرد", body: { action: "settle", how: "check" } },
  reconnect: { label: "اربط الحساب", href: "/accounts" },
  answer_faq: { label: "اكتب إجابتها", href: "/agent?s=instructions" },
};

export default function Copilot({ panel, conv, me, busy, act, onUse, onClose }: CopilotProps) {
  const adviceWords = useText(adviceWords$);
  const [help, setHelp] = useState<AssistResult | null>(null);
  const [failed, setFailed] = useState(false);
  const { classification: c, approval, customer } = panel;
  const waiting = approval?.status === "pending";

  async function ask() {
    setFailed(false);
    const r = await act<AssistResult>({ action: "assist" }, "assist");
    if (r) setHelp(r);
    else setFailed(true);
  }

  function step(a: Act) {
    if (a === "send") return document.getElementById("reply")?.focus(), onClose();
    void act(a === "assign_me" ? { action: "assign", to: me } : STEP[a].body!, a === "settle" ? "check" : a);
  }

  return (
    <>
      <header>
        <h2>مساعد الردود</h2>
        <button type="button" className="btn small quiet closer" onClick={onClose}>
          اقفل
        </button>
      </header>
      <div className="body">
        {panel.escalation && (
          <p className="notice warn" role="note">
            {adviceWords.urgent[panel.escalation]}
          </p>
        )}

        {panel.advice.length > 0 && (
          <section aria-labelledby="cp-next">
            <h3 id="cp-next">الخطوة الجاية</h3>
            <ul className="steps">
              {panel.advice.map((a) => (
                <li key={a.act}>
                  <span>{adviceWords.why[a.why]}</span>
                  {STEP[a.act].href ? (
                    <Link className="btn small" href={STEP[a.act].href!}>
                      {STEP[a.act].label}
                    </Link>
                  ) : (
                    <button type="button" className={`btn small${a.act === "hide" ? " danger" : ""}`} disabled={busy !== null} onClick={() => step(a.act)}>
                      {STEP[a.act].label}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="cp-help">
          <h3 id="cp-help">ملخص وردود مقترحة</h3>
          {help ? (
            <>
              <p>{help.summary}</p>
              <p className="muted">عايز إيه: {help.wants}</p>
              <ul className="options">
                {help.replies.map((r, i) => (
                  <li key={i}>
                    <span className="muted">{r.label}</span>
                    <p>{r.text}</p>
                    {r.doubt && <small className="doubt">راجعه: {explain(r.doubt)}</small>}
                    <button type="button" className="btn small" onClick={() => onUse(r.text)}>
                      حطه في الرد
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn small quiet" disabled={busy !== null} onClick={ask}>
                {busy === "assist" ? "بيفكر..." : "اقتراحات تانية"}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn small" disabled={busy !== null} onClick={ask}>
                {busy === "assist" ? "بيقرا المحادثة..." : "لخّص واقترح ردود"}
              </button>
              {failed && <small className="doubt">المساعد مردش دلوقتي. جرّب تاني بعد شوية.</small>}
            </>
          )}
        </section>

        <section aria-labelledby="cp-read">
          <h3 id="cp-read">فهم الرسالة</h3>
          {c ? (
            <dl className="facts">
              <div>
                <dt>النوع</dt>
                <dd>
                  <span className={`tag ${conv.category ?? ""}`}>{CATEGORY[conv.category ?? ""] ?? "مش محدد"}</span>
                </dd>
              </div>
              <div>
                <dt>النبرة</dt>
                <dd>{c.isHostile ? "حادة" : c.sentiment ? SENTIMENT[c.sentiment] : "مش متسجلة"}</dd>
              </div>
              <div>
                <dt>التأكد</dt>
                <dd>{percent(c.confidence)}</dd>
              </div>
              {c.mentionsMoneyOrPromise && (
                <div>
                  <dt>انتبه</dt>
                  <dd>فيها فلوس أو وعد</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="muted">المساعد لسه ماقراهاش، أو اتقفلت من غير ما يحتاج يقراها.</p>
          )}
        </section>

        {approval && (waiting || approval.status === "execution_failed") && (
          <section aria-labelledby="cp-why">
            <h3 id="cp-why">{waiting ? "ليه مستنية موافقتك" : "آخر محاولة ماكملتش"}</h3>
            <p>{explain(waiting ? approval.reason : (approval.error ?? approval.reason))}</p>
            {waiting && (
              <div className="row" style={{ gap: 6 }}>
                <RiskTag risk={approval.risk} />
                {approval.risk_reasons.map((r) => (
                  <span className="tag" key={r}>
                    {explain(r)}
                  </span>
                ))}
              </div>
            )}
            {waiting && <p className="muted">الموافقة متاحة لحد {dateTime(approval.expires_at)}</p>}
          </section>
        )}

        <section aria-labelledby="cp-src">
          <h3 id="cp-src">من معلوماتك</h3>
          {panel.sources.length ? (
            <ul className="sources">
              {panel.sources.map((s) => (
                <li key={`${s.kind}-${s.id}`}>
                  <details>
                    <summary>
                      <span className="tag">{KIND[s.kind] ?? s.kind}</span>
                      <span className="name">{s.kind === "note" ? "ملاحظة من عندك" : s.title}</span>
                      {s.used && <span className="used">في المسودة</span>}
                    </summary>
                    <p>{s.text ?? "افتح قاعدة المعرفة عشان تشوف النص."}</p>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              مفيش معلومة عندك تخص السؤال ده. <Link href="/knowledge">ضيفها في قاعدة المعرفة</Link>
            </p>
          )}
        </section>

        {customer && (
          <section aria-labelledby="cp-who">
            <h3 id="cp-who">الشخص</h3>
            <p>
              {customer.conversations > 1 ? `${num(customer.conversations)} محادثات معاه` : "أول محادثة معاه"}
              {customer.firstSeen && customer.conversations > 1 && `، من ${dateTime(customer.firstSeen)}`}
            </p>
            {Object.keys(customer.categories).length > 0 && customer.conversations > 1 && (
              <div className="row" style={{ gap: 6 }}>
                {Object.entries(customer.categories).map(([k, n]) => (
                  <span key={k} className={`tag ${k}`}>
                    {CATEGORY[k] ?? k} {num(n)}
                  </span>
                ))}
              </div>
            )}
            {customer.earlier.length > 0 && (
              <ul className="earlier">
                {customer.earlier.map((e, i) => (
                  <li key={i}>
                    <span className="muted">{timeAgo(e.at)}</span> {e.last ?? "من غير نص"}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}

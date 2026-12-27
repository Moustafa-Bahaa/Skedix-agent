"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { REASON } from "@/modules/conversations/rules";
import { CATEGORY, clockTime, initialOf } from "./labels";

interface Props {
  backHref: string;
  conv: {
    id: string;
    kind: "comment" | "message";
    platform: "facebook" | "instagram";
    status: string;
    category: string | null;
    contactName: string | null;
    postText: string | null;
    error: string | null;
    decisionReason: string | null;
    channelName: string;
    canSend: boolean;
    /** The run that was preparing a reply was cut off. */
    stuck: boolean;
  };
  messages: {
    id: string;
    out: boolean;
    text: string;
    at: string;
    by: string;
    author: string | null;
  }[];
  /** `failed`: the last attempt to send it was refused, so nothing was posted. */
  draft: { id: string; text: string; confidence: number | null; failed: boolean } | null;
  /** A reply that may or may not have reached the platform. Nothing else is sent until it is settled. */
  unknownSend: { text: string; at: string } | null;
}

const PLATFORM = { facebook: "فيسبوك", instagram: "إنستجرام" };

function confColor(c: number) {
  return c >= 0.8 ? "var(--ok)" : c >= 0.7 ? "#9a6a00" : "var(--bad)";
}

export default function Thread({ backHref, conv, messages, draft, unknownSend }: Props) {
  const router = useRouter();
  const [text, setText] = useState(draft?.text ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState(false);
  const [notFound, setNotFound] = useState(false);

  async function act(body: object, label: string) {
    setBusy(label);
    setErr(null);
    try {
      const res = await fetch(`/api/conversations/${conv.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        router.refresh(); // someone else may have answered, or the outcome is now unknown
        // 502: the platform's own words, often in English.
        throw new Error(label === "send" && res.status === 502 && json.error ? `الرد ماتبعتش. السبب من ${PLATFORM[conv.platform]}: ${json.error}` : (json.error ?? "حصل خطأ"));
      }
      if (label === "check") setNotFound(json.settled === false);
      if (label === "send") {
        setText("");
        setSentNote(true);
      }
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const where =
    conv.kind === "message"
      ? `رسالة خاصة على ${PLATFORM[conv.platform]}`
      : `كومنت على ${PLATFORM[conv.platform]}`;
  const needsOwner = conv.status === "needs_owner";
  const isSpam = conv.category === "spam";
  const showDraftBubble = Boolean(draft) && text.trim().length > 0;
  const conf = draft?.confidence ?? null;
  const reason = conv.decisionReason ?? "";
  const closed = conv.status === "done" || conv.status === "ignored";
  const closedNote =
    conv.status === "auto_replied"
      ? "المساعد رد على ده لوحده."
      : reason === "answered on the platform"
        ? `اترد عليه من ${PLATFORM[conv.platform]} نفسه، فاتقفل هنا لوحده.`
        : reason === "comment deleted on the platform"
          ? "صاحب الكومنت مسحه، فاتقفل."
          : reason === REASON.waitingAutomation
            ? "الكومنت فيه كلمة من كلمات أوتوميشن Business Suite، فبنستنى رده. لو مردش في خلال دقايق، Skedix هيرد."
            : reason === REASON.noWords
              ? "اتقفل لوحده: الكومنت مفيهوش كلام يترد عليه."
              : reason === REASON.otherAutomation
                ? "اتقفل لوحده: الأوتوميشن التاني بيرد على الكلمة دي."
                : conv.status === "ignored"
                  ? "المساعد اعتبره سبام ومش محتاج رد."
                  : null;

  return (
    <>
      <header>
        <div className="who">
          <Link
            href={backHref}
            className="btn small quiet"
            aria-label="رجوع للقايمة"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
          <span className={`avatar big ${conv.platform}`} aria-hidden="true">
            {initialOf(conv.contactName)}
          </span>
          <div
            style={{ display: "flex", flexDirection: "column", minWidth: 0 }}
          >
            <h2>{conv.contactName ?? "بدون اسم"}</h2>
            <span className="muted sub">
              {where} في {conv.channelName}
              {conv.category && (
                <span className={`tag ${conv.category}`}>
                  {CATEGORY[conv.category] ?? conv.category}
                </span>
              )}
            </span>
          </div>
        </div>
        <div className="row thread-actions">
          {closed ? (
            <button className="btn small" disabled={busy !== null} onClick={() => act({ action: "reopen" }, "reopen")}>
              {conv.status === "ignored" && reason.startsWith("spam") ? "مش سبام، رجّعها" : "رجّعها"}
            </button>
          ) : (
            <>
              {conv.kind === "comment" && (
                <button className="btn small quiet danger" disabled={busy !== null} onClick={() => act({ action: "spam" }, "spam")}>
                  سبام
                </button>
              )}
              {conv.kind === "comment" && isSpam && (
                <button className="btn small danger" disabled={busy !== null} onClick={() => act({ action: "hide" }, "hide")}>
                  اخفيه من المنصة
                </button>
              )}
              <button className="btn small" disabled={busy !== null} onClick={() => act({ action: "done" }, "done")}>
                خلصت منها
              </button>
            </>
          )}
        </div>
      </header>

      <div className="msgs" aria-live="polite">
        {conv.kind === "comment" && conv.postText && (
          <div className="post-ref">
            على البوست: {conv.postText.slice(0, 160)}
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`bubble${m.out ? " out" : ""}`}>
            <span>{m.text}</span>
            <span className="meta">
              {clockTime(m.at)}
              {m.out &&
                (m.by === "agent"
                  ? "، رد المساعد لوحده"
                  : m.author
                    ? `، من ${PLATFORM[conv.platform]}`
                    : "، ردك")}
            </span>
          </div>
        ))}
        {showDraftBubble && (
          <div className="bubble draft">
            <span className="meta">مسودة، لسه ماتبعتتش</span>
            <span>{text}</span>
          </div>
        )}
      </div>

      <div className="composer">
        {closedNote && <div className="notice ok">{closedNote}</div>}
        {unknownSend && (
          <div className="notice bad" role="alert" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <p>
              الاتصال بميتا اتقطع وإحنا بنبعت الرد ده، ومش عارفين وصل ولا لأ: «{unknownSend.text.slice(0, 200)}» ({clockTime(unknownSend.at)}).
              افتح {PLATFORM[conv.platform]} وشوف، وقولنا. مش هنبعت حاجة تانية هنا قبلها.
            </p>
            {notFound && <p>دوّرنا على {PLATFORM[conv.platform]} وملقيناش الرد، بس ده مش دليل أكيد. بص بنفسك قبل ما تختار «ماوصلش».</p>}
            <div className="row">
              <button className="btn small" disabled={busy !== null} onClick={() => act({ action: "settle", how: "check" }, "check")}>
                {busy === "check" ? "بيدور..." : "دوّر عليه"}
              </button>
              <button className="btn small" disabled={busy !== null} onClick={() => act({ action: "settle", how: "was_sent" }, "settle")}>
                الرد وصل
              </button>
              <button className="btn small danger" disabled={busy !== null} onClick={() => act({ action: "settle", how: "not_sent" }, "settle")}>
                ماوصلش
              </button>
            </div>
          </div>
        )}
        {conv.stuck && !unknownSend && (
          <div className="notice warn">
            تجهيز الرد على دي اتقطع في النص. هنرجعلها لوحدنا مع أول تحديث، أو دوس «اكتب رد تاني»، أو رد بنفسك.
          </div>
        )}
        {reason.startsWith("held: quick reply has a restricted link") && (
          <div className="notice warn">
            الرد السريع فيه لينك تواصل أو لينك مختصر، فمستني موافقتك. لو عايزه يتبعت لوحده، ضيف اللينك في «اللينكات المسموحة» في إعدادات السبام.
          </div>
        )}
        {needsOwner && !unknownSend && reason === "processing was interrupted several times" && (
          <div className="notice warn">تجهيز الرد اتقطع كذا مرة، فمحتاج ردك إنت.</div>
        )}
        {needsOwner && !unknownSend && (conv.category === "job_request" || conv.category === "complaint" || reason.startsWith("complaint")) && (
          <div className="notice warn">
            {conv.category === "job_request" ? "طلب شغل" : "شكوى"}، فالمساعد
            مكتبش رد. ده محتاجك إنت.
          </div>
        )}
        {conv.status === "error" && conv.error && (
          <div className="notice bad">
            حصلت مشكلة وإحنا بنجهز الرد. هنجرب تاني بكرة، أو دوس «اكتب رد تاني».
          </div>
        )}
        {!conv.canSend && (
          <div className="notice warn">
            عدى أكتر من 24 ساعة على آخر رسالة من الشخص، وميتا مش بتسمح بالرد من
            هنا. رد عليه من {PLATFORM[conv.platform]} نفسه.
          </div>
        )}
        {draft?.failed && !unknownSend && busy !== "send" && (
          <div className="notice bad" role="alert">
            آخر محاولة إرسال فشلت، والرد ماوصلش. كلامك لسه موجود: عدّله أو ابعته تاني. لو اتكررت، رد من {PLATFORM[conv.platform]} نفسه.
          </div>
        )}
        {err && (
          <div className="notice bad" role="alert">
            {err}
          </div>
        )}
        {sentNote && !err && <div className="notice ok">الرد اتبعت.</div>}

        {draft && conf !== null && (
          <div className="conf">
            <span>ثقة المساعد في الرد</span>
            <span className="bar" aria-hidden="true">
              <span
                style={{
                  width: `${Math.round(conf * 100)}%`,
                  background: confColor(conf),
                }}
              />
            </span>
            <span style={{ fontWeight: 600, color: confColor(conf) }}>
              {Math.round(conf * 100)}%
            </span>
          </div>
        )}

        <label className="field">
          <span className="sr">الرد</span>
          <textarea
            className="input"
            rows={3}
            placeholder={draft ? "" : "اكتب ردك هنا"}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSentNote(false);
            }}
          />
        </label>
        <div className="row">
          <button
            className="btn primary"
            disabled={busy !== null || !text.trim() || !conv.canSend || Boolean(unknownSend)}
            onClick={() =>
              act({ action: "reply", text, draftId: draft?.id }, "send")
            }
          >
            {busy === "send" ? "بيتبعت..." : "ابعت الرد"}
          </button>
          {!needsOwner && !unknownSend && (
            <button
              className="btn"
              disabled={busy !== null}
              onClick={() => act({ action: "redraft" }, "redraft")}
            >
              {busy === "redraft" ? "بيكتب..." : "اكتب رد تاني"}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

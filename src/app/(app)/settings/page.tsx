import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { countBacklog, listChannels } from "@/lib/db";
import { telegramReady } from "@/lib/telegram";
import AutomationRules from "./AutomationRules";
import AutoReplyToggle from "./AutoReplyToggle";
import Backlog from "./Backlog";
import BrandForm from "./BrandForm";
import Channels from "./Channels";
import QuickReplies from "./QuickReplies";
import SpamRules from "./SpamRules";
import Telegram from "./Telegram";

export const metadata: Metadata = { title: "الإعدادات · Skedix Agent" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "accounts", label: "الحسابات والتنبيهات" },
  { id: "replies", label: "الردود الآلية" },
  { id: "spam", label: "السبام" },
  { id: "brand", label: "صوت البراند" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ s?: string; connected?: string; error?: string; welcome?: string }>;
}) {
  const { ws, role, user } = await requirePage();
  const sp = await searchParams;
  const section: Section = SECTIONS.some((x) => x.id === sp.s) ? (sp.s as Section) : "accounts";
  const brand = brandOf(ws);
  const canEdit = role !== "member";

  return (
    <div className="main">
      <div className="panel page">
        <header>
          <div>
            <h1>الإعدادات</h1>
            <p className="muted">إعدادات {ws.name}</p>
          </div>
        </header>

        <nav className="subnav" aria-label="أقسام الإعدادات">
          {SECTIONS.map((x) => (
            <Link key={x.id} href={x.id === "accounts" ? "/settings" : `/settings?s=${x.id}`} className={section === x.id ? "on" : ""} aria-current={section === x.id ? "page" : undefined}>
              {x.label}
            </Link>
          ))}
        </nav>

        {sp.welcome && <div className="notice ok">مساحة الشغل جاهزة. أول خطوة: اربط صفحة فيسبوك، وحساب إنستجرام المربوط بيها هيتربط معاها.</div>}
        {sp.connected && <div className="notice ok">اتربط {sp.connected} حساب. الكومنتات والرسايل الجديدة هتوصل صندوق الوارد.</div>}
        {sp.error && <div className="notice bad">{sp.error}</div>}

        {section === "accounts" && (
          <>
            <Channels
              canEdit={canEdit}
              channels={(await listChannels(ws.id))
                .filter((c) => c.status !== "disconnected")
                .map((c) => ({ id: c.id, platform: c.platform, name: c.name, username: c.username, status: c.status, error: c.error }))}
            />
            <Telegram canEdit={canEdit} ready={telegramReady()} connected={Boolean(ws.telegram_chat_id)} />
            <section className="section me-card" aria-label="حسابك">
              <h2>حسابك</h2>
              <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
                <span className="muted ltr">{user.email}</span>
                <form action="/auth/signout" method="post">
                  <button className="btn small" type="submit">
                    اخرج
                  </button>
                </form>
              </div>
              <div className="row muted" style={{ gap: 16, fontSize: 13 }}>
                <a href="/privacy">الخصوصية</a>
                <a href="/terms">الشروط</a>
                <a href="/data-deletion">حذف البيانات</a>
              </div>
            </section>
          </>
        )}

        {section === "replies" && (
          <>
            <AutoReplyToggle enabled={ws.auto_reply_enabled} canEdit={canEdit} />
            <QuickReplies canEdit={canEdit} rules={brand.quickReplies} maxPerHour={brand.quickReplyMaxPerHour} />
            <AutomationRules canEdit={canEdit} skip={brand.skip} />
            <Backlog canEdit={canEdit} queued={await countBacklog(ws.id)} />
          </>
        )}

        {section === "spam" && <SpamRules canEdit={canEdit} rules={brand.spam} />}

        {section === "brand" && (
          <BrandForm
            canEdit={canEdit}
            brand={{
              description: brand.description,
              audience: brand.audience,
              language: brand.language,
              voice: brand.voice,
              sampleCaptions: brand.sampleCaptions,
              bannedWords: brand.bannedWords,
              praiseReplies: brand.praiseReplies,
              defaultHashtags: brand.defaultHashtags,
              emojiPolicy: brand.emojiPolicy,
              faqs: brand.faqs,
            }}
          />
        )}
      </div>
    </div>
  );
}

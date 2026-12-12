import type { Metadata } from "next";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { countBacklog, listChannels } from "@/lib/db";
import { telegramReady } from "@/lib/telegram";
import Channels from "./Channels";
import BrandForm from "./BrandForm";
import QuickReplies from "./QuickReplies";
import Backlog from "./Backlog";
import Telegram from "./Telegram";

export const metadata: Metadata = { title: "الإعدادات · Skedix Agent" };
export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string; welcome?: string }>;
}) {
  const { ws, role } = await requirePage();
  const sp = await searchParams;
  const channels = await listChannels(ws.id);
  const brand = brandOf(ws);
  const canEdit = role !== "member";

  return (
    <div className="main">
      <div className="panel page">
        <header>
          <div>
            <h1>الإعدادات</h1>
            <p className="muted">إعدادات {ws.name}: الحسابات المربوطة، وطريقة كلام البراند، والتنبيهات.</p>
          </div>
        </header>

        {sp.welcome && (
          <div className="notice ok">مساحة الشغل جاهزة. أول خطوة: اربط صفحة فيسبوك، وحساب إنستجرام المربوط بيها هيتربط معاها.</div>
        )}
        {sp.connected && <div className="notice ok">اتربط {sp.connected} حساب. الكومنتات والرسايل الجديدة هتوصل صندوق الوارد.</div>}
        {sp.error && <div className="notice bad">{sp.error}</div>}

        <Channels
          canEdit={canEdit}
          channels={channels
            .filter((c) => c.status !== "disconnected")
            .map((c) => ({ id: c.id, platform: c.platform, name: c.name, username: c.username, status: c.status, error: c.error }))}
        />

        <Telegram canEdit={canEdit} ready={telegramReady()} connected={Boolean(ws.telegram_chat_id)} />

        <QuickReplies canEdit={canEdit} rules={brand.quickReplies} maxPerHour={brand.quickReplyMaxPerHour} />

        <Backlog canEdit={canEdit} queued={await countBacklog(ws.id)} />

        <BrandForm
          canEdit={canEdit}
          slug={ws.slug}
          autoReply={ws.auto_reply_enabled}
          brand={{
            description: brand.description,
            audience: brand.audience,
            language: brand.language,
            voice: brand.voice,
            sampleCaptions: brand.sampleCaptions,
            bannedWords: brand.bannedWords,
            defaultHashtags: brand.defaultHashtags,
            emojiPolicy: brand.emojiPolicy,
            faqs: brand.faqs,
            skip: brand.skip,
          }}
        />
      </div>
    </div>
  );
}

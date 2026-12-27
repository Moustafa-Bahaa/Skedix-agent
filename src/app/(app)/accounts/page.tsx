import type { Metadata } from "next";
import { requirePage } from "@/lib/auth";
import { listChannels } from "@/lib/db";
import { PageHead } from "../ui";
import Channels from "./Channels";

export const metadata: Metadata = { title: "الحسابات المربوطة · Skedix Agent" };
export const dynamic = "force-dynamic";

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string; welcome?: string }> }) {
  const { ws, role } = await requirePage();
  const sp = await searchParams;
  const channels = (await listChannels(ws.id)).filter((c) => c.status !== "disconnected");
  return (
    <div className="main">
      <div className="panel page">
        <PageHead title="الحسابات المربوطة" hint="الصفحات والحسابات اللي كومنتاتها ورسايلها بتوصل هنا." />
        {sp.welcome && <div className="notice ok">مساحة الشغل جاهزة. أول خطوة: اربط صفحة فيسبوك، وحساب إنستجرام المربوط بيها هيتربط معاها.</div>}
        {sp.connected && <div className="notice ok">اتربط {sp.connected} حساب. الكومنتات والرسايل الجديدة هتوصل صندوق الوارد.</div>}
        {sp.error && <div className="notice bad">{sp.error}</div>}
        <Channels
          canEdit={role !== "member"}
          channels={channels.map((c) => ({ id: c.id, platform: c.platform, name: c.name, username: c.username, status: c.status, error: c.error, syncedAt: c.synced_at ?? null }))}
        />
      </div>
    </div>
  );
}

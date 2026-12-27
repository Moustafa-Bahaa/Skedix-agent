import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { countBacklog } from "@/lib/db";
import { listMembers } from "@/lib/members";
import { telegramReady } from "@/lib/telegram";
import type { Role } from "@/shared/types";
import { day } from "../format";
import { PageHead, Subnav } from "../ui";
import AutomationRules from "./AutomationRules";
import Backlog from "./Backlog";
import QuickReplies from "./QuickReplies";
import SpamRules from "./SpamRules";
import Telegram from "./Telegram";

export const metadata: Metadata = { title: "الفريق والإعدادات · Skedix Agent" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "team", label: "الفريق" },
  { id: "replies", label: "الردود السريعة" },
  { id: "spam", label: "السبام" },
  { id: "alerts", label: "التنبيهات" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

/** Where what used to be here lives now. Connecting a page and creating a workspace still come back to /settings. */
const MOVED: Record<string, string> = { accounts: "/accounts", brand: "/agent?s=instructions" };
const ROLE: Record<Role, string> = { owner: "صاحب المساحة", admin: "أدمن", member: "عضو" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ s?: string; connected?: string; error?: string; welcome?: string }> }) {
  const sp = await searchParams;
  const back = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => ["connected", "error", "welcome"].includes(e[0]) && typeof e[1] === "string"));
  if (back.size) redirect(`/accounts?${back}`);
  if (sp.s && MOVED[sp.s]) redirect(MOVED[sp.s]);

  const { ws, role, user } = await requirePage();
  const section: Section = SECTIONS.find((x) => x.id === sp.s)?.id ?? "team";
  const brand = brandOf(ws);
  const canEdit = role !== "member";

  return (
    <div className="main">
      <div className="panel page">
        <PageHead title="الفريق والإعدادات" hint={`إعدادات ${ws.name}`} />
        <Subnav base="/settings" sections={SECTIONS} on={section} label="أقسام الإعدادات" />

        {section === "team" && (
          <section className="section" aria-labelledby="team-title">
            <div>
              <h2 id="team-title">الفريق</h2>
              <p className="muted">الناس اللي بتشتغل على {ws.name}. أي حد فيهم ينفع يتابع محادثات. الإعدادات ومعلومات البراند بيعدلها صاحب المساحة والأدمن بس.</p>
            </div>
            <ul className="lines">
              {(await listMembers(ws.id)).map((m) => (
                <li key={m.id}>
                  <span className="ltr">{m.email ?? `عضو ${m.id.slice(0, 8)}`}</span>
                  <span className="tag">{ROLE[m.role]}</span>
                  {m.id === user.id && <span className="tag question">إنت</span>}
                  <span className="muted spacer">من {day(m.joinedAt)}</span>
                </li>
              ))}
            </ul>
            <p className="muted">دعوة أعضاء جداد من هنا لسه مش متاحة.</p>
          </section>
        )}

        {section === "replies" && (
          <>
            <p className="muted">
              عايز المساعد يرد لوحده أو يستنى موافقتك؟ ده من <a href="/agent">مركز المساعد</a>.
            </p>
            <QuickReplies canEdit={canEdit} rules={brand.quickReplies} maxPerHour={brand.quickReplyMaxPerHour} />
            <AutomationRules canEdit={canEdit} skip={brand.skip} />
            <Backlog canEdit={canEdit} queued={await countBacklog(ws.id)} />
          </>
        )}

        {section === "spam" && <SpamRules canEdit={canEdit} rules={brand.spam} />}
        {section === "alerts" && <Telegram canEdit={canEdit} ready={telegramReady()} connected={Boolean(ws.telegram_chat_id)} />}
      </div>
    </div>
  );
}

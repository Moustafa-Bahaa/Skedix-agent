import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getText } from "@/i18n/server";
import { auth } from "@/i18n/text/auth";
import { currentUser } from "@/lib/auth";
import { listMyWorkspaces } from "@/lib/db";
import { mayStart } from "@/lib/signups";
import AuthFrame from "../AuthFrame";
import WorkspaceForm from "./WorkspaceForm";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(auth)).onboarding.page} · Skedix Agent` });
export const dynamic = "force-dynamic";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const [sp, mine, words] = await Promise.all([searchParams, listMyWorkspaces(user.id), getText(auth)]);
  if (mine.length && !sp.new) redirect("/inbox");
  if (!mayStart(user, mine.length))
    return (
      <AuthFrame title={words.closed.title} hint={words.closed.hint}>
        <p>
          <Link href="/">{words.closed.home}</Link>
        </p>
      </AuthFrame>
    );
  const t = words.onboarding;
  return (
    <AuthFrame title={mine.length ? t.another : t.first} hint={t.hint}>
      <WorkspaceForm />
      {mine.length > 0 && (
        <p>
          <Link href="/inbox">{t.back}</Link>
        </p>
      )}
    </AuthFrame>
  );
}

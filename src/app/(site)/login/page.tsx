import type { Metadata } from "next";
import Link from "next/link";
import { getText } from "@/i18n/server";
import { auth } from "@/i18n/text/auth";
import { signupsOpen } from "@/lib/signups";
import { localPath } from "@/shared/text";
import { Notice } from "@/ui/Notice";
import AuthForm from "../AuthForm";
import AuthFrame from "../AuthFrame";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(auth)).login.page} · Skedix Agent` });

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, t] = await Promise.all([searchParams, getText(auth)]);
  return (
    <AuthFrame title={t.login.title} hint={t.login.hint}>
      {sp.error && <Notice tone="error">{t.linkUsed}</Notice>}
      <AuthForm mode="login" next={localPath(sp.next)} />
      {signupsOpen() && (
        <p>
          {t.login.other} <Link href="/signup">{t.login.otherLink}</Link>
        </p>
      )}
    </AuthFrame>
  );
}

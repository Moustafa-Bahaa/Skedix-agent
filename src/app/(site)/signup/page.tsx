import type { Metadata } from "next";
import Link from "next/link";
import { getText } from "@/i18n/server";
import { auth } from "@/i18n/text/auth";
import AuthForm from "../AuthForm";
import AuthFrame from "../AuthFrame";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(auth)).signup.page} · Skedix Agent` });

export default async function SignupPage() {
  const t = await getText(auth);
  return (
    <AuthFrame title={t.signup.title} hint={t.signup.hint}>
      <AuthForm mode="signup" next="/onboarding" />
      <p>
        {t.agree} <a href="/terms">{t.terms}</a> {t.and}
        <a href="/privacy">{t.privacy}</a>.
      </p>
      <p>
        {t.signup.other} <Link href="/login">{t.signup.otherLink}</Link>
      </p>
    </AuthFrame>
  );
}

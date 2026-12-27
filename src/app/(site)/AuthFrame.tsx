import Link from "next/link";
import PublicLanguage from "@/app/PublicLanguage";
import { getText } from "@/i18n/server";
import { common } from "@/i18n/text/common";
import { shell } from "@/i18n/text/shell";
import s from "./auth.module.css";

/** Around signing in, signing up and the first workspace. */
export default async function AuthFrame({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const [c, w] = await Promise.all([getText(common), getText(shell)]);
  return (
    <main className={s.page}>
      <div className={s.top}>
        <Link href="/" className={s.brand}>
          <span className={s.mark} aria-hidden="true">
            S
          </span>
          {c.product}
        </Link>
        <PublicLanguage />
      </div>
      <div className={s.box}>
        <div>
          <h1>{title}</h1>
          <p>{hint}</p>
        </div>
        {children}
      </div>
      <nav className={s.legal} aria-label={w.sections}>
        <a href="/privacy">{w.privacy}</a>
        <a href="/terms">{w.terms}</a>
        <a href="/data-deletion">{w.dataDeletion}</a>
      </nav>
    </main>
  );
}

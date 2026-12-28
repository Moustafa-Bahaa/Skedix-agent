import { BusinessLine } from "@/app/BusinessInfo";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import PublicLanguage from "@/app/PublicLanguage";
import { getText } from "@/i18n/server";
import { shell } from "@/i18n/text/shell";
import { site } from "@/i18n/text/site";
import { currentUser } from "@/lib/auth";
import { CONTACT_EMAIL } from "../legal";
import Demo from "./home/Demo";
import s from "./home/home.module.css";
import WaitlistForm from "./home/WaitlistForm";

export async function generateMetadata(): Promise<Metadata> {
  const { title, description } = await getText(site);
  return { title, description };
}
export const dynamic = "force-dynamic";

export default async function Home() {
  if (await currentUser()) redirect("/inbox");
  const [t, w] = await Promise.all([getText(site), getText(shell)]);

  return (
    <div className={s.page}>
      <header className={s.nav}>
        <Link href="/" className={s.logo} aria-label="Skedix Agent">
          <span className={s.mark} aria-hidden="true">
            S
          </span>
          Skedix Agent
        </Link>
        <nav className={s.navLinks} aria-label={t.links}>
          <a href="#how">{t.how}</a>
          <a href="#features">{t.what}</a>
          <PublicLanguage />
          <Link href="/login" className={s.signin}>
            {t.signIn}
          </Link>
        </nav>
      </header>

      <main>
        <section className={s.hero}>
          <div className={s.heroText}>
            <p className={s.soon}>{t.soon}</p>
            <h1>{t.headline}</h1>
            <p className={s.lede}>{t.lede}</p>
            <WaitlistForm id="top" />
          </div>
          <Demo />
        </section>

        <section id="how" className={s.section}>
          <h2>{t.how}</h2>
          <ol className={s.steps}>
            {t.steps.map((x, i) => (
              <li key={x.t}>
                <span className={s.stepNo} aria-hidden="true">
                  {i + 1}
                </span>
                <h3>{x.t}</h3>
                <p>{x.d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="features" className={s.section}>
          <h2>{t.whatTitle}</h2>
          <dl className={s.features}>
            {t.features.map((f) => (
              <div key={f.t}>
                <dt>{f.t}</dt>
                <dd>{f.d}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={`${s.section} ${s.control}`}>
          <div>
            <h2>{t.controlTitle}</h2>
            <p className={s.lede}>{t.controlLede}</p>
          </div>
          <ul>
            {t.control.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>

        <section className={`${s.section} ${s.final}`}>
          <h2>{t.finalTitle}</h2>
          <p className={s.lede}>{t.finalLede}</p>
          <WaitlistForm id="bottom" />
        </section>
      </main>

      <footer className={s.foot}>
        <span>Skedix Agent</span>
        <BusinessLine />
        <nav aria-label={t.legal}>
          <a href="/privacy">{w.privacy}</a>
          <a href="/terms">{w.terms}</a>
          <a href="/data-deletion">{w.dataDeletion}</a>
          <a href={`mailto:${CONTACT_EMAIL}`} dir="ltr">
            {CONTACT_EMAIL}
          </a>
        </nav>
      </footer>
    </div>
  );
}

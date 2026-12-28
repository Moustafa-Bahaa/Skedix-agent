import type { Metadata } from "next";
import Link from "next/link";
import { getText } from "@/i18n/server";
import { shell } from "@/i18n/text/shell";
import { requirePage } from "@/lib/auth";
import { Card } from "@/ui/Card";
import { Icon } from "@/ui/Icon";
import { Page, PageHead } from "@/ui/Page";
import { NAV } from "../_shell/destinations";
import s from "../_shell/shell.module.css";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(shell)).nav.more.label} · Skedix Agent` });

/** What doesn't fit in the phone's bottom bar. */
export default async function MorePage() {
  const [{ ws }, t] = await Promise.all([requirePage(), getText(shell)]);
  return (
    <Page>
      <PageHead title={t.nav.more.label} hint={<bdi>{ws.name}</bdi>} />
      <Card flush as="div">
        <nav aria-label={t.allSections}>
          <ul className={s.more}>
            {NAV.map((n) => (
              <li key={n.id}>
                <Link href={n.href}>
                  <Icon name={n.icon} size={21} />
                  <span>{t.nav[n.id].label}</span>
                  <Icon name="chevron-right" size={17} />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </Card>
    </Page>
  );
}

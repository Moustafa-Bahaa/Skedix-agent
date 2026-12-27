import type { Metadata } from "next";
import { getText } from "@/i18n/server";
import { shell } from "@/i18n/text/shell";
import { LinkButton } from "@/ui/Button";
import { Empty } from "@/ui/State";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(shell)).notFoundTitle} · Skedix Agent` });

export default async function NotFound() {
  const t = await getText(shell);
  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
      <Empty icon="circle-help" title={t.notFoundTitle} action={<LinkButton tone="primary" href="/">{t.goHome}</LinkButton>}>
        {t.notFoundHint}
      </Empty>
    </main>
  );
}

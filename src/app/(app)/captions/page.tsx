import type { Metadata } from "next";
import { getText } from "@/i18n/server";
import { content } from "@/i18n/text/content";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import Studio from "./Studio";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(content)).title} · Skedix Agent` });

export default async function ContentPage() {
  const t = await getText(content);
  return (
    <Page>
      <PageHead title={t.title} hint={t.hint} />
      <Notice>{t.noPublish}</Notice>
      <Studio />
    </Page>
  );
}

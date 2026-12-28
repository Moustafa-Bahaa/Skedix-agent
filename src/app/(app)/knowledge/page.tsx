import type { Metadata } from "next";
import { getText } from "@/i18n/server";
import { knowledge } from "@/i18n/text/knowledge";
import { requirePage } from "@/lib/auth";
import { RULE_KINDS } from "@/modules/knowledge/item";
import { listDocuments, listKnowledge } from "@/modules/knowledge/manage";
import { listNotes } from "@/modules/memory/notes";
import { Card } from "@/ui/Card";
import { Icon } from "@/ui/Icon";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { Page, PageHead } from "@/ui/Page";
import { Tabs } from "@/ui/Tabs";
import Documents from "./Documents";
import Facts from "./Facts";
import Notes from "./Notes";

export const generateMetadata = async (): Promise<Metadata> => ({ title: `${(await getText(knowledge)).title} · Skedix Agent` });
export const dynamic = "force-dynamic";

const SECTIONS = ["facts", "rules", "documents", "notes"] as const;

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const [{ ws, role }, sp, t] = await Promise.all([requirePage(), searchParams, getText(knowledge)]);
  const on = SECTIONS.find((x) => x === sp.s) ?? "facts";
  const canEdit = role !== "member";
  const isRule = (kind: string) => (RULE_KINDS as readonly string[]).includes(kind);
  const arrow = <Icon name="chevron-right" size={17} />;

  return (
    <Page>
      <PageHead title={t.title} hint={t.hint} />
      <Tabs label={t.sectionsLabel} on={on} items={SECTIONS.map((id) => ({ id, label: t.sections[id], href: id === "facts" ? "/knowledge" : `/knowledge?s=${id}` }))} />
      {!canEdit && <Notice>{t.readOnly}</Notice>}
      {(on === "facts" || on === "rules") && (
        <>
          <p style={{ color: "var(--color-text-muted)" }}>{t.about[on]}</p>
          <Facts key={on} rules={on === "rules"} canEdit={canEdit} items={(await listKnowledge(ws)).filter((k) => isRule(k.kind) === (on === "rules"))} />
        </>
      )}
      {on === "documents" && <Documents canEdit={canEdit} documents={await listDocuments(ws)} />}
      {on === "notes" && <Notes canEdit={canEdit} notes={await listNotes(ws)} />}
      {on === "facts" && (
        <Card flush title={t.elsewhere}>
          <Items>
            <Item href="/agent?s=instructions" title={t.brand.title} more={t.brand.more} side={arrow} />
            <Item href="/settings?s=spam" title={t.links.title} more={t.links.more} side={arrow} />
          </Items>
        </Card>
      )}
    </Page>
  );
}

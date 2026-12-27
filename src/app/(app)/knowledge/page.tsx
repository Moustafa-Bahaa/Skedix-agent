import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth";
import { RULE_KINDS } from "@/modules/knowledge/item";
import { listDocuments, listKnowledge } from "@/modules/knowledge/manage";
import { listNotes } from "@/modules/memory/notes";
import { PageHead, Subnav } from "../ui";
import { Documents, Items, Notes } from "./Manager";

export const metadata: Metadata = { title: "قاعدة المعرفة · Skedix Agent" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "facts", label: "المعلومات" },
  { id: "rules", label: "القواعد" },
  { id: "documents", label: "المستندات" },
  { id: "notes", label: "ملاحظات" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

const ABOUT: Record<Section, React.ReactNode> = {
  facts: (
    <>
      منتجات وأسعار وسياسات وإجابات. المساعد بيرجع ليها وهو بيكتب المسودات. الأسئلة اللي ينفع يرد عليها لوحده مكانها <Link href="/agent?s=instructions">تعليمات المساعد</Link>.
    </>
  ),
  rules: "إزاي يرد، وإيه اللي مايتكلمش فيه. بتتطبق على كل رد.",
  documents: "نصوص أطول زي سياسة الاسترجاع أو دليل المنتج. المساعد بياخد منها الجزء اللي يخص السؤال.",
  notes: "سياق مؤقت عن الشغل، زي «العرض بيخلص الجمعة». بيسترشد بيها ومابيقولهاش للناس كحقيقة.",
};

export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { ws, role } = await requirePage();
  const sp = await searchParams;
  const on: Section = SECTIONS.find((x) => x.id === sp.s)?.id ?? "facts";
  const canEdit = role !== "member";
  const isRule = (kind: string) => (RULE_KINDS as readonly string[]).includes(kind);

  return (
    <div className="main">
      <main className="panel page">
        <PageHead title="قاعدة المعرفة" hint="اللي المساعد يعرفه عن شغلك. كله مكتوب بإيد ناس، والمساعد مابيضيفش فيها حاجة." />
        <Subnav base="/knowledge" sections={SECTIONS} on={on} label="أقسام قاعدة المعرفة" />
        <p className="muted">{ABOUT[on]}</p>
        {(on === "facts" || on === "rules") && <Items key={on} rules={on === "rules"} canEdit={canEdit} items={(await listKnowledge(ws)).filter((k) => isRule(k.kind) === (on === "rules"))} />}
        {on === "documents" && <Documents canEdit={canEdit} documents={await listDocuments(ws)} />}
        {on === "notes" && <Notes canEdit={canEdit} notes={await listNotes(ws)} />}
      </main>
    </div>
  );
}

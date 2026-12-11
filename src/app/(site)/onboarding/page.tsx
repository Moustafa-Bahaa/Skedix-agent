import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { listMyWorkspaces } from "@/lib/db";
import WorkspaceForm from "./WorkspaceForm";

export const metadata: Metadata = { title: "مساحة شغل جديدة · Skedix Agent" };
export const dynamic = "force-dynamic";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const sp = await searchParams;
  const mine = await listMyWorkspaces(user.id);
  if (mine.length && !sp.new) redirect("/inbox");
  return (
    <main className="auth">
      <div className="panel">
        <div>
          <h1>{mine.length ? "مساحة شغل جديدة" : "خلّينا نبدأ"}</h1>
          <p className="muted">
            كل مساحة شغل فيها صفحات براند واحد وطريقة كلامه. لو بتدير صفحات لأكتر من عميل، اعمل لكل عميل مساحة لوحده.
          </p>
        </div>
        <WorkspaceForm />
      </div>
    </main>
  );
}

import { listInbox } from "@/lib/db";
import { env } from "@/lib/env";
import ApprovalList from "./ApprovalList";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  try {
    const items = await listInbox(env().BRAND_ID, 100);
    return (
      <main>
        <h1>الموافقات</h1>
        <ApprovalList initial={items} />
      </main>
    );
  } catch (e) {
    return (
      <main>
        <h1>الموافقات</h1>
        <p className="muted ltr">{String(e)}</p>
      </main>
    );
  }
}

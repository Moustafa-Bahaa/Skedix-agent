"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useText } from "@/i18n/client";
import { analytics } from "@/i18n/text/analytics";
import { Button } from "@/ui/Button";
import { Notice } from "@/ui/Notice";
import { useAct } from "@/ui/useAct";

/** Asks for a report now. It is written after the answer, so the person looks for it again themselves. */
export default function Ask() {
  const t = useText(analytics);
  const router = useRouter();
  const { act, busy, err } = useAct();
  const [asked, setAsked] = useState(false);
  return (
    <>
      <div>
        <Button icon="sparkles" busy={busy !== null} onClick={async () => setAsked((await act("ask", "/api/reports", null, { still: true })) !== null)}>
          {busy ? t.asking : t.now}
        </Button>
      </div>
      {err && <Notice tone="error">{err}</Notice>}
      {asked && !err && (
        <Notice tone="success" action={<Button size="sm" icon="refresh-cw" onClick={() => (setAsked(false), router.refresh())}>{t.refresh}</Button>}>
          {t.asked}
        </Notice>
      )}
    </>
  );
}

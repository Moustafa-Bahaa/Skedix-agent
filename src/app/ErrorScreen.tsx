"use client";

import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { shell } from "@/i18n/text/shell";
import { Button, LinkButton } from "@/ui/Button";
import { Failed } from "@/ui/State";

/** A screen that couldn't be made. The number is in our logs beside the real reason, which never shows here. */
export default function ErrorScreen({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useText(common);
  const w = useText(shell);
  return (
    <Failed
      title={t.failedTitle}
      action={
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <Button tone="primary" icon="refresh-cw" onClick={retry}>
            {t.retry}
          </Button>
          <LinkButton tone="quiet" href="/overview">
            {w.goHome}
          </LinkButton>
        </div>
      }
    >
      {t.failedHint}
      {error.digest && (
        <>
          {" "}
          {w.errorCode(error.digest)}
        </>
      )}
    </Failed>
  );
}

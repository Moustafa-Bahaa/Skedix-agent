"use client";

import { useEffect } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { Button } from "./Button";
import { cx } from "./cx";
import { Notice } from "./Notice";
import s from "./ui.module.css";

/** At the end of a long form, always in sight: whether there is something to save, and why it failed. */
export function SaveBar({ dirty, busy, err, onSave }: { dirty: boolean; busy: boolean; err: string | null; /** Leave out in a form: the button submits it. */ onSave?: () => void }) {
  const t = useText(common);
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
  return (
    <div className={cx(s.saveBar, (dirty || err) && s.saveBarUp)}>
      {err && <Notice tone="error">{err}</Notice>}
      <div>
        <Button type={onSave ? "button" : "submit"} tone="primary" busy={busy} disabled={!dirty} onClick={onSave}>
          {busy ? t.saving : t.save}
        </Button>
        <span role="status">{dirty ? t.unsaved : ""}</span>
      </div>
    </div>
  );
}

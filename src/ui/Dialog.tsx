"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "./Button";
import { cx } from "./cx";
import s from "./ui.module.css";

interface Props {
  open: boolean;
  title: string;
  /** What the button that closes it is called. */
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  /** side: slides in from the end of the line; from the bottom on a phone. */
  kind?: "center" | "side";
  footer?: React.ReactNode;
}

/** The browser's own dialog: it holds the focus, closes with Escape, and gives the focus back. */
export function Dialog({ open, title, closeLabel, onClose, children, kind = "center", footer }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = box.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={box} aria-labelledby={id} className={cx(s.dialog, kind === "side" && s.side)}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClose={() => open && onClose()}
      onMouseDown={(e) => e.target === box.current && onClose()} // on the dimmed page, not in the box
    >
      {open && (
        <div className={s.dialogBox}>
          <header className={s.dialogHead}>
            <h2 id={id}>{title}</h2>
            <Button tone="quiet" size="sm" icon="x" iconOnly onClick={onClose}>
              {closeLabel}
            </Button>
          </header>
          <div className={s.dialogBody}>{children}</div>
          {footer && <footer className={s.dialogFoot}>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** Asks before something that can't be taken back. Names the thing, and the button says what it does. */
export function Confirm({ open, title, children, confirm, cancel, busy, tone = "danger", onConfirm, onCancel }: { open: boolean; title: string; children: React.ReactNode; confirm: string; cancel: string; busy?: boolean; /** primary: it can't be undone, but nothing is lost. */ tone?: "danger" | "primary"; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Dialog
      open={open} title={title} closeLabel={cancel} onClose={onCancel}
      footer={
        <>
          <Button tone={tone} busy={busy} onClick={onConfirm}>
            {confirm}
          </Button>
          <Button tone="quiet" disabled={busy} autoFocus onClick={onCancel}>
            {cancel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

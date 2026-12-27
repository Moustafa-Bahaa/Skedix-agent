"use client";

import { useId } from "react";
import s from "./ui.module.css";

/** A few extra words on hover and on focus. Never the only place something is said. */
export function Tooltip({ text, children }: { text: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <span className={s.tipBox} aria-describedby={id}>
      {children}
      <span id={id} role="tooltip" className={s.tip}>
        {text}
      </span>
    </span>
  );
}

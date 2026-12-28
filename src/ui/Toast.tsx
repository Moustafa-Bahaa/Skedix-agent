"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import s from "./ui.module.css";

interface Toast { id: number; tone: "success" | "error"; text: string }
type Say = (tone: Toast["tone"], text: string) => void;

const Context = createContext<Say>(() => {});
/** Says how something went, wherever the person has moved to since. Errors about a field belong beside it, not here. */
export const useToast = () => useContext(Context);

const STAYS = { success: 4_000, error: 9_000 };

function One({ toast, close, closeLabel }: { toast: Toast; close: () => void; closeLabel: string }) {
  const [held, setHeld] = useState(false);
  const done = useRef(close);
  done.current = close;
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => done.current(), STAYS[toast.tone]);
    return () => clearTimeout(t);
  }, [held, toast.tone]);
  return (
    <div className={cx(s.toast, s[`toast-${toast.tone}`])} role={toast.tone === "error" ? "alert" : "status"} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <Icon name={toast.tone === "error" ? "circle-x" : "circle-check"} />
      <span dir="auto">{toast.text}</span>
      <button type="button" onClick={close} aria-label={closeLabel}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}

export function ToastProvider({ closeLabel, children }: { closeLabel: string; children: React.ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(0);
  const say = useCallback<Say>((tone, text) => setList((l) => [...l.filter((t) => t.text !== text).slice(-2), { id: ++next.current, tone, text }]), []);
  return (
    <Context.Provider value={useMemo(() => say, [say])}>
      {children}
      <div className={s.toasts}>
        {list.map((t) => (
          <One key={t.id} toast={t} closeLabel={closeLabel} close={() => setList((l) => l.filter((x) => x.id !== t.id))} />
        ))}
      </div>
    </Context.Provider>
  );
}

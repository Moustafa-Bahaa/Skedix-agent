import { SHAPES, type IconName } from "./icons/shapes";
import s from "./ui.module.css";

export type { IconName };

/** These point somewhere: in Arabic they point the other way. */
const DIRECTIONAL: ReadonlySet<IconName> = new Set(["arrow-right", "chevron-left", "chevron-right", "corner-up-left", "log-out", "send"]);

/** Decoration by default. With a label it is read out, for the rare icon that stands alone. */
export function Icon({ name, size = 18, label, className = "" }: { name: IconName; size?: number; label?: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={size > 24 ? 1.5 : 1.75} strokeLinecap="round" strokeLinejoin="round"
      className={`${s.icon} ${DIRECTIONAL.has(name) ? s.flips : ""} ${className}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {SHAPES[name]}
    </svg>
  );
}

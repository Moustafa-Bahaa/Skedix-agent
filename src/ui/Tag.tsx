import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./ui.module.css";

export type Tone = "neutral" | "success" | "warning" | "error" | "info" | "brand" | "praise" | "facebook" | "instagram";

export const Tag = ({ tone = "neutral", icon, title, children }: { tone?: Tone; icon?: IconName; title?: string; children: React.ReactNode }) => (
  <span className={cx(s.tag, s[`tone-${tone}`])} title={title}>
    {icon && <Icon name={icon} size={13} />}
    {children}
  </span>
);

/** How many wait. Says nothing for zero. */
export const Count = ({ n, label, tone = "brand" }: { n: number; label?: string; tone?: "brand" | "warning" }) =>
  n > 0 ? (
    <span className={cx(s.count, tone === "warning" && s.countWarn)} title={label}>
      <bdi dir="ltr">{n > 99 ? "99+" : n}</bdi>
      {label && <span className={s.sr}> {label}</span>}
    </span>
  ) : null;

/** A state in one glance: the colour never stands alone, the words say the same. */
export const Status = ({ tone, children }: { tone: "success" | "warning" | "error" | "neutral"; children: React.ReactNode }) => (
  <span className={s.status}>
    <span className={cx(s.dot, s[`dot-${tone}`])} aria-hidden="true" />
    {children}
  </span>
);

/** The first letter of a name, or "?" when it has none. */
export function initial(name: string | null | undefined): string {
  const letter = (name ?? "").replace(/[^\p{L}]/gu, "").charAt(0);
  return letter ? letter.toUpperCase() : "?";
}

export const Avatar = ({ name, platform, size = "md" }: { name: string | null; platform?: "facebook" | "instagram"; size?: "sm" | "md" | "lg" }) => (
  <span className={cx(s.avatar, s[`avatar-${size}`], platform && s[`tone-${platform}`])} aria-hidden="true">
    <bdi>{initial(name)}</bdi>
  </span>
);

import Link from "next/link";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./ui.module.css";

interface Look {
  /** primary: the one thing this screen is for. quiet: next to something stronger. */
  tone?: "primary" | "default" | "quiet" | "danger";
  size?: "md" | "sm";
  icon?: IconName;
  /** Only the icon shows; the children are still read out. */
  iconOnly?: boolean;
  wide?: boolean;
}

const look = ({ tone = "default", size = "md", iconOnly, wide }: Look, extra?: string) => cx(s.btn, tone !== "default" && s[tone], size === "sm" && s.sm, iconOnly && s.square, wide && s.wide, extra);

type ButtonProps = Look & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className"> & { /** Working on it: can't be pressed again, and says so. */ busy?: boolean; className?: string; ref?: React.Ref<HTMLButtonElement> };

export function Button({ tone, size, icon, iconOnly, wide, busy, disabled, children, className, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={look({ tone, size, iconOnly, wide }, className)} {...rest}>
      {busy ? <span className={s.spinner} aria-hidden="true" /> : icon && <Icon name={icon} size={size === "sm" ? 16 : 18} />}
      {iconOnly ? <span className={s.sr}>{children}</span> : children}
    </button>
  );
}

type LinkProps = Look & { href: string; children: React.ReactNode; className?: string; /** A plain page load, for addresses that aren't a screen (an API route that redirects). */ reload?: boolean; title?: string };

export function LinkButton({ href, reload, tone, size, icon, iconOnly, wide, children, className, title }: LinkProps) {
  const inner = (
    <>
      {icon && <Icon name={icon} size={size === "sm" ? 16 : 18} />}
      {iconOnly ? <span className={s.sr}>{children}</span> : children}
    </>
  );
  const props = { href, title, className: look({ tone, size, iconOnly, wide }, className) };
  return reload ? <a {...props}>{inner}</a> : <Link {...props}>{inner}</Link>;
}

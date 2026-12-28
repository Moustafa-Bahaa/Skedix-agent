import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./ui.module.css";

const ICON: Record<"info" | "success" | "warning" | "error", IconName> = { info: "info", success: "circle-check", warning: "triangle-alert", error: "circle-x" };

/** Something to know, in the place it is about. An error is read out at once; the rest wait their turn. */
export function Notice({ tone = "info", action, children }: { tone?: keyof typeof ICON; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={cx(s.notice, s[`notice-${tone}`])} role={tone === "error" ? "alert" : "status"}>
      <Icon name={ICON[tone]} />
      <div className={s.noticeBody}>{children}</div>
      {action}
    </div>
  );
}

import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import s from "./ui.module.css";

/** Nothing here yet: what this place is for, and how to fill it. */
export const Empty = ({ icon = "inbox", title, children, action, compact }: { icon?: IconName; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; compact?: boolean }) => (
  <div className={cx(s.state, compact && s.stateCompact)}>
    <span className={s.stateIcon}>
      <Icon name={icon} size={compact ? 20 : 26} />
    </span>
    <b>{title}</b>
    {children && <p>{children}</p>}
    {action}
  </div>
);

/** It should be here, and isn't. */
export const Failed = ({ title, children, action, compact }: { title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; compact?: boolean }) => (
  <div className={cx(s.state, s.stateFailed, compact && s.stateCompact)} role="alert">
    <span className={s.stateIcon}>
      <Icon name="triangle-alert" size={compact ? 20 : 26} />
    </span>
    <b>{title}</b>
    {children && <p>{children}</p>}
    {action}
  </div>
);

/** The shape of what is coming. Read out once as `label`, not line by line. */
export const Skeleton = ({ lines = 3, label, block }: { lines?: number; label?: string; /** One area of this height, in place of lines. */ block?: number }) => (
  <div className={s.skeleton} role={label ? "status" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    {block ? <span className={s.bone} style={{ height: block }} /> : Array.from({ length: lines }, (_, i) => <span key={i} className={s.bone} style={{ width: `${[92, 76, 84, 58][i % 4]}%` }} />)}
  </div>
);

import { useId } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import s from "./ui.module.css";

interface Around {
  label: React.ReactNode;
  /** The label is read out but not shown. */
  hideLabel?: boolean;
  hint?: React.ReactNode;
  error?: string | null;
  className?: string;
}

/** The label, the hint and the error of a field, tied to it for people who can't see them together. */
function Around({ id, label, hideLabel, hint, error, className, children }: Around & { id: string; children: React.ReactNode }) {
  return (
    <div className={cx(s.field, className)}>
      <label htmlFor={id} className={hideLabel ? s.sr : s.label}>
        {label}
      </label>
      {children}
      {hint && !error && (
        <small id={`${id}-more`} className={s.hint}>
          {hint}
        </small>
      )}
      {error && (
        <small id={`${id}-more`} className={s.fieldError} role="alert">
          <Icon name="triangle-alert" size={14} />
          {error}
        </small>
      )}
    </div>
  );
}
const described = (id: string, a: Around) => ({ id, "aria-describedby": a.hint || a.error ? `${id}-more` : undefined, "aria-invalid": a.error ? true : undefined });

type Own<T> = Around & Omit<T, "className">;

export function Input({ label, hideLabel, hint, error, className, id: given, ...rest }: Own<React.InputHTMLAttributes<HTMLInputElement>>) {
  const own = useId();
  const id = given ?? own;
  const a = { label, hideLabel, hint, error, className };
  return (
    <Around id={id} {...a}>
      <input className={s.input} {...described(id, a)} {...rest} />
    </Around>
  );
}

export function Textarea({ label, hideLabel, hint, error, className, ref, id: given, ...rest }: Own<React.TextareaHTMLAttributes<HTMLTextAreaElement>> & { ref?: React.Ref<HTMLTextAreaElement> }) {
  const own = useId();
  const id = given ?? own;
  const a = { label, hideLabel, hint, error, className };
  return (
    <Around id={id} {...a}>
      <textarea ref={ref} className={cx(s.input, s.area)} dir="auto" {...described(id, a)} {...rest} />
    </Around>
  );
}

export function Select({ label, hideLabel, hint, error, className, size, children, id: given, ...rest }: Omit<Own<React.SelectHTMLAttributes<HTMLSelectElement>>, "size"> & { size?: "sm" }) {
  const own = useId();
  const id = given ?? own;
  const a = { label, hideLabel, hint, error, className };
  return (
    <Around id={id} {...a}>
      <span className={s.selectBox}>
        <select className={cx(s.input, s.select, size === "sm" && s.inputSm)} {...described(id, a)} {...rest}>
          {children}
        </select>
        <Icon name="chevron-down" size={16} />
      </span>
    </Around>
  );
}

/** A yes or no. As a switch when it takes effect as a setting, as a box when it is one of several. */
export function Check({ children, as = "box", hint, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & { as?: "box" | "switch"; hint?: React.ReactNode }) {
  return (
    <label className={s.check}>
      <input type="checkbox" role={as === "switch" ? "switch" : undefined} className={as === "switch" ? s.switch : s.box} {...rest} />
      <span>
        {children}
        {hint && <small className={s.hint}>{hint}</small>}
      </span>
    </label>
  );
}

/** One of a few, each with its explanation. */
export function Choices<T extends string>({ name, label, value, options, disabled, onChange }: { name: string; label: string; value: T; options: { id: T; label: string; what: string }[]; disabled?: boolean; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={s.choices}>
      {options.map((o) => (
        <label key={o.id} className={cx(s.choice, value === o.id && s.chosen)}>
          <input type="radio" name={name} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} />
          <span>
            <b>{o.label}</b>
            <small className={s.hint}>{o.what}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

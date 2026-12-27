import { cx } from "./cx";
import s from "./ui.module.css";

/** One screen. `wide`: uses all the room there is, for boards and tables. */
export const Page = ({ wide, children }: { wide?: boolean; children: React.ReactNode }) => (
  <main id="content" tabIndex={-1} className={cx(s.page, wide && s.pageWide)}>
    {children}
  </main>
);

export const PageHead = ({ title, hint, children }: { title: React.ReactNode; hint?: React.ReactNode; /** What can be done here. */ children?: React.ReactNode }) => (
  <header className={s.pageHead}>
    <div>
      <h1>{title}</h1>
      {hint && <p>{hint}</p>}
    </div>
    {children && <div className={s.pageActions}>{children}</div>}
  </header>
);

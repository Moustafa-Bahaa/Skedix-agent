import Link from "next/link";
import type { Overview as Data } from "@/modules/analytics/overview";
import { num } from "../format";
import { CATEGORY } from "./labels";

const WEEKDAY = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "short", timeZone: "UTC" });
const dayLabel = (key: string) => WEEKDAY.format(new Date(`${key}T12:00:00Z`));

/** The week at a glance: what came in, and who handled it. */
export default function Overview({
  data,
  brandName,
  connected,
  backlog = 0,
  children,
}: {
  data: Data;
  brandName: string;
  connected: boolean;
  backlog?: number;
  /** What the page adds under the numbers. */
  children?: React.ReactNode;
}) {
  const max = Math.max(1, ...data.days.map((d) => d.count));
  const share = data.week ? Math.round((data.handledForYou / data.week) * 100) : 0;

  if (!connected) {
    return (
      <div className="overview">
        <div className="ov-lead">
          <h2>أهلًا بيك في Skedix</h2>
          <p>اربط صفحة فيسبوك، وحساب إنستجرام المربوط بيها هيتربط معاها. أول ما ييجي كومنت، المساعد هيقراه ويجهزلك الرد.</p>
          <a className="btn primary" href="/accounts">
            اربط صفحة
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="overview">
      <div className="ov-lead">
        <span className="ov-kicker">آخر 7 أيام على {brandName}</span>
        {data.week && !data.handledForYou ? (
          <h2>
            <span className="ov-big">{num(data.week)}</span>
            <span>كومنت ورسالة وصلوا</span>
          </h2>
        ) : data.week ? (
          <h2>
            <span className="ov-big">{num(data.handledForYou)}</span>
            <span>
              من {num(data.week)} كومنت ورسالة اتقفلوا من غير ما تلمسهم
              {share ? <em> ({num(share)}%)</em> : null}
            </span>
          </h2>
        ) : (
          <h2>
            <span>لسه مفيش كومنتات الأسبوع ده. أول ما توصل هتلاقيها هنا.</span>
          </h2>
        )}
      </div>

      <dl className="ov-stats">
        <div>
          <dt>النهارده</dt>
          <dd>{num(data.today)}</dd>
        </div>
        <div>
          <dt>رديت عليهم إنت</dt>
          <dd>{num(data.youAnswered)}</dd>
        </div>
        <div className={data.waiting ? "warn" : ""}>
          <dt>مستنيين ردك</dt>
          <dd>{num(data.waiting)}</dd>
        </div>
      </dl>

      <figure className="ov-chart" aria-label="عدد الكومنتات والرسايل كل يوم">
        <div className="bars">
          {data.days.map((d, i) => (
            <div key={d.day} className={`bar${i === data.days.length - 1 ? " today" : ""}`}>
              <span className="v">{d.count ? num(d.count) : ""}</span>
              <span className="b" style={{ height: `${Math.max(3, (d.count / max) * 100)}%` }} />
              <span className="d">{i === data.days.length - 1 ? "النهارده" : dayLabel(d.day)}</span>
            </div>
          ))}
        </div>
      </figure>

      {data.byCategory.length > 0 && (
        <div className="ov-cats">
          <span className="muted">الناس كانت بتكتب إيه</span>
          <ul>
            {data.byCategory.slice(0, 6).map((c) => (
              <li key={c.key}>
                <span className={`tag ${c.key}`}>{CATEGORY[c.key] ?? c.key}</span>
                <span>{num(c.count)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {children}

      {backlog > 0 && (
        <p className="notice ok" style={{ margin: 0 }}>
          فيه {num(backlog)} كومنت قديم في الطابور، وبيتعامل معاهم شوية شوية مع كل مزامنة.
        </p>
      )}

      {data.waiting > 0 && (
        <Link className="btn primary ov-cta" href="/inbox">
          شوف اللي مستنيك
        </Link>
      )}
    </div>
  );
}

import { listReports } from "@/lib/db";
import { env } from "@/lib/env";
import GenerateButton from "./GenerateButton";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  let reports: Awaited<ReturnType<typeof listReports>> = [];
  let error: string | null = null;
  try {
    reports = await listReports(env().BRAND_ID);
  } catch (e) {
    error = String(e);
  }

  return (
    <main>
      <h1>التقارير الأسبوعية</h1>
      <GenerateButton />
      {error && <p className="muted ltr">{error}</p>}
      {!error && !reports.length && <p className="muted">لسه مفيش تقارير. أول تقرير بيطلع يوم السبت.</p>}
      {reports.map((r) => (
        <div className="card" key={r.id}>
          <div className="muted">
            {new Date(r.period_start).toLocaleDateString("ar-EG")} إلى {new Date(r.period_end).toLocaleDateString("ar-EG")}
          </div>
          <h3>{r.report.headline}</h3>
          {r.report.bestPost && <p>أحسن بوست: {r.report.bestPost.why}</p>}
          {r.report.worstPost && <p>أضعف بوست: {r.report.worstPost.why}</p>}
          {r.report.patterns.length > 0 && (
            <ol>
              {r.report.patterns.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
          )}
          <b>للأسبوع الجاي</b>
          <ol>
            {r.report.nextWeek.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ol>
        </div>
      ))}
    </main>
  );
}

import type { Metadata } from "next";
import { requirePage } from "@/lib/auth";
import { listReports } from "@/lib/db";
import GenerateButton from "./GenerateButton";

export const metadata: Metadata = { title: "التحليلات · Skedix Agent" };
export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const { ws } = await requirePage();
  const reports = await listReports(ws.id);

  return (
    <div className="main">
      <div className="panel page">
        <header>
          <div>
            <h1>التحليلات</h1>
            <p className="muted">تقرير كل سبت الصبح: أحسن وأضعف بوست والسبب، واقتراحات للأسبوع الجاي.</p>
          </div>
          <GenerateButton />
        </header>
        {!reports.length && (
          <div className="report-empty">
            <p>أول تقرير بيطلع يوم السبت الصبح لوحده، أو دوس «اعمل تقرير دلوقتي». هتلاقي فيه:</p>
            <ul>
              <li>أحسن بوست في الأسبوع، وليه نجح أكتر من الباقي.</li>
              <li>أضعف بوست، والحاجة اللي غالبًا قللت تفاعله.</li>
              <li>الناس كانت بتسأل عن إيه أكتر في الكومنتات والرسايل.</li>
              <li>3 أفكار محددة للبوستات الجاية، مبنية على الأرقام دي.</li>
            </ul>
          </div>
        )}
        {reports.map((r) => (
          <section className="section" key={r.id}>
            <span className="muted">
              من {new Date(r.period_start).toLocaleDateString("ar-EG-u-nu-latn")} لـ {new Date(r.period_end).toLocaleDateString("ar-EG-u-nu-latn")}
            </span>
            <h2>{r.report.headline}</h2>
            <div className="grid2">
              {r.report.bestPost && (
                <div className="notice ok" style={{ flexDirection: "column", gap: 4 }}>
                  <b>أحسن بوست</b>
                  {r.report.bestPost.why}
                </div>
              )}
              {r.report.worstPost && (
                <div className="notice warn" style={{ flexDirection: "column", gap: 4 }}>
                  <b>أضعف بوست</b>
                  {r.report.worstPost.why}
                </div>
              )}
            </div>
            {r.report.patterns.length > 0 && (
              <ul style={{ margin: 0, paddingInlineStart: 20 }}>
                {r.report.patterns.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
            <h3>للأسبوع الجاي</h3>
            <ul style={{ margin: 0, paddingInlineStart: 20 }}>
              {r.report.nextWeek.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

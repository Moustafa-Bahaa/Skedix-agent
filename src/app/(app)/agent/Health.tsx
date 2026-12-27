import type { AgentStats } from "@/modules/analytics/agent";
import type { Health as Report } from "@/modules/analytics/health";
import { num, percent, seconds } from "../format";
import { Stats } from "../ui";
import { PURPOSE, toolLabel } from "./labels";

const QUEUE = { ok: "ماشي عادي", late: "متأخر", stopped: "واقف" };
/** Short answers take less than a second: whole seconds would say nothing. */
const quick = (s: number | null) => (s === null ? "—" : s < 10 ? `${num(Math.round(s * 10) / 10)} ث` : seconds(s));
const dollars = (n: number) => `${n > 0 && n < 0.01 ? "أقل من " : ""}${num(Math.max(n > 0 ? 0.01 : 0, Math.round(n * 100) / 100))} دولار`;

/** Whether the machinery is well, in numbers from its own records. */
export default function Health({ health: h, stats }: { health: Report; stats: AgentStats }) {
  const { llm, tools, queue, events } = h;
  return (
    <>
      {queue && queue.state !== "ok" && (
        <div className="notice bad">
          {queue.state === "stopped" ? "الشغل المؤجل واقف" : "الشغل المؤجل متأخر"}: أقدم مهمة مستنية من {num(queue.lateMinutes)} دقيقة. غالبًا الجدولة مش بتنادي الموقع.
        </div>
      )}
      <section className="section" aria-labelledby="h-agent">
        <h2 id="h-agent">المساعد في {num(h.days)} أيام</h2>
        <Stats
          items={[
            { label: "خلصت من غير مشاكل", value: percent(stats.successRate), note: `من ${num(stats.runs)}`, warn: stats.successRate !== null && stats.successRate < 0.9 },
            { label: "فيها مشكلة", value: num(stats.failed), warn: stats.failed > 0 },
            { label: "متوسط الوقت", value: seconds(stats.avgSeconds) },
            { label: "اقتراحات اتوافق عليها", value: percent(stats.approvals.rate) },
            { label: "ردود من غير تدخل", value: percent(stats.automationRate) },
          ]}
        />
      </section>
      <section className="section" aria-labelledby="h-llm">
        <h2 id="h-llm">الموديل</h2>
        {!llm ? (
          <p className="muted">الأرقام دي لسه مش بتتسجل. محتاجة تحديث قاعدة البيانات رقم 0013.</p>
        ) : !llm.calls ? (
          <p className="muted">مفيش طلبات للموديل في المدة دي.</p>
        ) : (
          <>
            <Stats
              items={[
                { label: "طلبات", value: num(llm.calls), note: llm.failed + llm.refused ? `${num(llm.failed + llm.refused)} فشلت` : undefined, warn: llm.failed + llm.refused > llm.calls * 0.1 },
                { label: "الوقت المعتاد", value: quick(llm.median) },
                { label: "أبطأ ٥٪", value: quick(llm.p95), warn: (llm.p95 ?? 0) > 60 },
                { label: "توكنز", value: num(llm.input + llm.output) },
                { label: "تكلفة تقديرية", value: llm.cost === null ? "—" : dollars(llm.cost), note: llm.unpriced ? `${num(llm.unpriced)} طلب سعره مش معروف` : undefined },
              ]}
            />
            <ul className="lines">
              {llm.byPurpose.map((p) => (
                <li key={p.purpose}>
                  <b>{PURPOSE[p.purpose as keyof typeof PURPOSE] ?? p.purpose}</b>
                  <span className="muted">{num(p.calls)} طلب</span>
                  <span className="muted">{quick(p.median)}</span>
                  <span className="muted spacer">{num(p.tokens)} توكن</span>
                </li>
              ))}
            </ul>
            <p className="muted">التكلفة محسوبة بالسعر المدفوع المعلن. على الخطة المجانية مش بتدفع حاجة.</p>
          </>
        )}
      </section>
      <section className="section" aria-labelledby="h-work">
        <h2 id="h-work">الأدوات والشغل المؤجل</h2>
        <Stats
          items={[
            ...(tools ? [{ label: "أدوات فشلت", value: num(tools.failed), note: `من ${num(tools.total)}`, warn: (tools.rate ?? 0) > 0.05 }] : []),
            ...(queue
              ? [
                  { label: "الشغل المؤجل", value: QUEUE[queue.state], note: queue.waiting ? `${num(queue.waiting)} مستني` : undefined, warn: queue.state !== "ok" },
                  { label: "مهام فشلت نهائي", value: num(queue.failed), warn: queue.failed > 0 },
                ]
              : []),
            ...(events ? [{ label: "رسايل ماتعالجتش", value: num(events.failed), note: events.rejected ? `${num(events.rejected)} شكلها مش مقروء` : undefined, warn: events.failed > 0 }] : []),
          ]}
        />
        {Boolean(tools?.byTool.length) && (
          <ul className="lines">
            {tools!.byTool.map((t) => (
              <li key={t.tool}>
                <b>{toolLabel(t.tool)}</b>
                <span className="muted spacer">فشلت {num(t.failed)} مرة</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

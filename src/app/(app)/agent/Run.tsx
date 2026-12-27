import Link from "next/link";
import { explain } from "@/modules/policy/explain";
import type { ExecutionRow, ToolCallRow } from "@/shared/types";
import { dateTime, num, seconds } from "../format";
import { Stats } from "../ui";
import { ENDING, toolLabel } from "./labels";

const took = (r: ExecutionRow) => (r.finished_at ? (Date.parse(r.finished_at) - Date.parse(r.created_at)) / 1000 : null);
export const endingOf = (status: string) => ENDING[status as keyof typeof ENDING] ?? { label: status, tone: "" };

/** Everything on record about one run. The steps never hold what people wrote: that is in the conversation. */
export default function Run({ run, calls }: { run: ExecutionRow; calls: ToolCallRow[] }) {
  const end = endingOf(run.status);
  return (
    <section className="section" aria-labelledby="run-title">
      <div className="row">
        <Link className="btn small" href="/agent?s=activity">
          رجوع للسجل
        </Link>
        <h2 id="run-title">{end.label}</h2>
        <span className="muted">{dateTime(run.created_at)}</span>
        <Link className="spacer" href={`/inbox?t=all&c=${run.conversation_id}`}>
          افتح المحادثة
        </Link>
      </div>
      {run.reason && <p>{explain(run.reason)}</p>}
      {run.error && <p className="notice bad ltr">{run.error.slice(0, 400)}</p>}
      <Stats
        items={[
          { label: "الوقت", value: seconds(took(run)) },
          { label: "خطوات", value: num(run.steps.length) },
          { label: "طلبات للموديل", value: num(run.model_calls) },
          { label: "توكنز", value: num(run.input_tokens + run.output_tokens) },
        ]}
      />
      <ol className="trace">
        {run.steps.map((s) => {
          const call = calls.find((c) => c.tool === s.name);
          return (
            <li key={s.n} className={s.status === "failed" ? "bad" : s.status === "denied" ? "held" : ""}>
              <div className="row">
                <b>{toolLabel(s.name)}</b>
                {s.status === "denied" && <span className="tag tone-wait">اتمنع بالقواعد</span>}
                {s.status === "failed" && <span className="tag tone-bad">فشل</span>}
                <span className="muted spacer">{s.ms !== undefined ? `${num(Math.round(s.ms / 100) / 10)} ث` : ""}</span>
              </div>
              <span className="muted ltr">{[s.detail, s.model, s.tokens && `${s.tokens} tokens`, call?.error_code].filter(Boolean).join(" · ")}</span>
            </li>
          );
        })}
      </ol>
      <p className="muted ltr">Run {run.id}</p>
    </section>
  );
}

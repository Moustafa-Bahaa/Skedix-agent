import Link from "next/link";
import { getFormat, getText } from "@/i18n/server";
import { knowledge, type Template } from "@/i18n/text/knowledge";
import { SECTIONS, URGENT, type Expected, type Health, type Problem } from "@/modules/knowledge/health";
import { LinkButton } from "@/ui/Button";
import { Card, Stats } from "@/ui/Card";
import { Icon, type IconName } from "@/ui/Icon";
import { Empty } from "@/ui/State";
import s from "./knowledge.module.css";

/** Which form fills each gap. */
const FILLS: Record<Expected, Template> = { products: "product", business: "business", shipping: "shipping", payment: "payment", returns: "return", refund: "refund" };
const place = (x: Problem["items"][number]) => `/knowledge?s=${x.kind === "document" ? "documents" : x.kind === "guideline" || x.kind === "restricted_topic" ? "rules" : "facts"}&item=${x.id}`;
const SHOWN = 6;

/** How the knowledge stands: what is in use, what needs someone, and what is missing. No score: every line is a plain question with its answer. */
export default async function Overview({ health, canEdit }: { health: Health; canEdit: boolean }) {
  const [t, f] = await Promise.all([getText(knowledge), getFormat()]);
  const o = t.overview;
  const { counts, problems, missing } = health;
  const conflicts = problems.filter((p) => p.check === "conflict").length;
  const now = problems.filter((p) => URGENT.includes(p.check));
  const later = problems.filter((p) => !URGENT.includes(p.check));
  const empty = !counts.active && !counts.documents && !problems.length;

  const list = (all: Problem[], icon: IconName, tone: string) => (
    <ul className={s.problems}>
      {all.map((p, i) => {
        const [title, what] = t.check[p.check];
        return (
          <li key={`${p.check}-${i}`}>
            <span className={`${s.mark} ${tone}`}>
              <Icon name={icon} size={18} />
            </span>
            <div>
              <h3>{p.conflict ? `${title}: ${t.disagree[p.conflict.about]}` : title}</h3>
              <p>{what}</p>
              <p className={s.links}>
                {p.items.slice(0, SHOWN).map((x, n) => (
                  <span key={`${x.id}-${n}`}>
                    {p.conflict && n > 0 && <small>{o.versus}</small>}
                    <Link href={place(x)}>
                      <bdi>{x.title}</bdi>
                      {x.detail && <small dir="auto"> {p.conflict?.about === "stock" ? t.stock[x.detail as keyof typeof t.stock] : x.detail}</small>}
                    </Link>
                  </span>
                ))}
                {p.items.length > SHOWN && <small>{o.more(p.items.length - SHOWN)}</small>}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <Stats
        items={[
          { label: o.active, value: f.num(counts.active + counts.documents), about: o.activeAbout },
          { label: o.confirm, value: f.num(counts.state.needs_confirming), about: o.confirmAbout, tone: counts.state.needs_confirming ? "warning" : undefined },
          { label: o.drafts, value: f.num(counts.state.draft), about: o.draftsAbout },
          { label: o.conflicts, value: f.num(conflicts), about: o.conflictsAbout, tone: conflicts ? "error" : undefined },
        ]}
      />
      {now.length > 0 && (
        <Card flush title={o.now}>
          {list(now, "triangle-alert", s.urgent)}
        </Card>
      )}
      {missing.length > 0 && (
        <Card title={o.missing} hint={o.missingHint}>
          <div className={s.gaps}>
            {missing.map((x) =>
              canEdit ? (
                <LinkButton key={x} size="sm" icon="plus" href={`/knowledge?s=facts&add=${FILLS[x]}`}>
                  {t.expected[x]}
                </LinkButton>
              ) : (
                <span key={x}>{t.expected[x]}</span>
              ),
            )}
          </div>
        </Card>
      )}
      {later.length > 0 && (
        <Card flush title={o.later}>
          {list(later, "info", s.calm)}
        </Card>
      )}
      {!problems.length && !empty && (
        <Card as="div">
          <Empty compact icon="circle-check" title={o.fine}>
            {o.fineHint}
          </Empty>
        </Card>
      )}
      <Card title={o.known}>
        {empty ? (
          <Empty compact icon="book-open" title={o.none}>
            {o.noItems}
          </Empty>
        ) : (
          <dl className={s.known}>
            {SECTIONS.map((x) => (
              <div key={x} className={counts.section[x] ? undefined : s.zero}>
                <dt>{t.section[x]}</dt>
                <dd>{f.num(counts.section[x])}</dd>
              </div>
            ))}
            <div className={counts.documents ? undefined : s.zero}>
              <dt>{t.sections.documents}</dt>
              <dd>{f.num(counts.documents)}</dd>
            </div>
            <div className={counts.rules ? undefined : s.zero}>
              <dt>{t.sections.rules}</dt>
              <dd>{f.num(counts.rules)}</dd>
            </div>
          </dl>
        )}
      </Card>
    </>
  );
}

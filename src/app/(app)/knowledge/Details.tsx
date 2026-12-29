"use client";

import { useFormat, useText } from "@/i18n/client";
import { knowledge } from "@/i18n/text/knowledge";
import type { PolicyData, ProductData } from "@/modules/knowledge/item";
import type { Snippet } from "@/modules/knowledge/rank";
import s from "./knowledge.module.css";

/** What an item says, part by part, in the reader's language. The model gets the same parts as plain text (item.ts, textOf). */
export default function Details({ fact }: { fact: Pick<Snippet, "kind" | "text" | "body" | "data"> }) {
  const t = useText(knowledge);
  const f = useFormat();
  if (fact.kind === "product" && fact.data) {
    const d = fact.data as ProductData;
    const price = (amount: number | undefined) => (amount === undefined ? t.sum.noPriceYet : `${f.money(amount, d.currency ?? "EGP")}${d.per ? ` / ${d.per}` : ""}`);
    const own = d.variants?.some((v) => v.amount !== undefined);
    const stock = d.variants?.some((v) => v.availability);
    const line = (amount: number | undefined, x: ProductData["availability"]) => `${price(amount)} · ${x ? t.stock[x] : t.sum.noStockYet}`;
    return (
      <ul className={s.details}>
        {fact.body && <li><bdi>{fact.body}</bdi></li>}
        {d.variants?.length
          ? d.variants.map((v) => (
              <li key={v.name}>
                <bdi>{v.name}</bdi>: {line(own ? v.amount : d.amount, stock ? v.availability : d.availability)}
              </li>
            ))
          : <li>{line(d.amount, d.availability ?? (d.available === false ? "unavailable" : undefined))}</li>}
        {Boolean(d.aliases?.length) && <li><small>{t.aliases}:</small> <bdi>{d.aliases!.join(f.list)}</bdi></li>}
        {d.sku && <li><small>{t.sku.split(/[،,]/)[0]}:</small> <bdi>{d.sku}</bdi></li>}
        {Boolean(d.conditions?.length) && <li><small>{t.conditions}:</small> <bdi>{d.conditions!.join(f.list)}</bdi></li>}
      </ul>
    );
  }
  if (fact.kind === "policy" && fact.data) {
    const d = fact.data as PolicyData;
    const money = (x: number) => f.money(x, d.fee!.currency);
    const rows: [string, string | false | undefined][] = [
      [t.appliesTo.replace(/[?؟]/, ""), d.appliesTo], [t.sum.areas, d.areas?.join(f.list)],
      [t.sum.time, d.days && (d.days.min !== undefined && d.days.min !== d.days.max ? t.sum.range(f.num(d.days.min), t.sum.days(d.days.max)) : t.sum.days(d.days.max))],
      [t.sum.fee, d.fee && [d.fee.amount ? money(d.fee.amount) : t.sum.free, d.freeOver !== undefined && t.sum.freeOver(money(d.freeOver))].filter(Boolean).join(f.list)],
      [t.methods, d.methods?.join(f.list)], [t.code.split(/[،,]/)[0], d.code], [t.conditions, d.conditions?.join(f.list)], [t.exceptions, d.exceptions?.join(f.list)],
    ];
    return (
      <ul className={s.details}>
        {fact.body && <li><bdi>{fact.body}</bdi></li>}
        {rows.map(([label, value]) => value && <li key={label}><small>{label}:</small> <bdi>{value}</bdi></li>)}
      </ul>
    );
  }
  return <p dir="auto">{fact.text}</p>;
}

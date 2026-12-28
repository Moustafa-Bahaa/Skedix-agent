"use client";

import { useEffect, useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { type DemoItem, site } from "@/i18n/text/site";
import s from "./home.module.css";

/** A scripted inbox, and marked as an example: each comment arrives, gets read, then lands where Skedix would put it. */
export default function Demo() {
  const t = useText(site).demo;
  const names = useText(common).platform;
  const script = t.script;
  const [shown, setShown] = useState<{ item: DemoItem; key: number; read: boolean }[]>([]);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setShown(script.slice(0, 4).map((item, i) => ({ item, key: i, read: true })));
      return;
    }
    let n = 0;
    const timers: number[] = [];
    const add = () => {
      const key = n;
      const item = script[n % script.length];
      n++;
      setShown((list) => [{ item, key, read: false }, ...list].slice(0, 4));
      timers.push(window.setTimeout(() => setShown((list) => list.map((x) => (x.key === key ? { ...x, read: true } : x))), 1300));
    };
    add();
    const id = window.setInterval(add, 2800);
    return () => {
      window.clearInterval(id);
      timers.forEach(window.clearTimeout);
    };
  }, [script]);

  return (
    <div className={s.demo} aria-label={t.label} role="img">
      <div className={s.demoHead}>
        <span>{t.head}</span>
        <span className={s.live}>{t.example}</span>
      </div>
      <ul className={s.demoList}>
        {shown.map(({ item, key, read }) => (
          <li key={key} className={s.demoItem}>
            <div className={s.demoTop}>
              <span className={`${s.av} ${s[item.net]}`}>{item.who.replace(/[^\p{L}]/gu, "").charAt(0).toUpperCase()}</span>
              <b>{item.who}</b>
              <span className={`${s.net} ${s[item.net]}`}>{names[item.net === "ig" ? "instagram" : "facebook"]}</span>
            </div>
            <p className={s.demoText} dir="auto">{item.text}</p>
            {read ? (
              <div className={s.demoOut}>
                <span className={`${s.chip} ${s[item.outcome]}`}>{t.outcome[item.outcome]}</span>
                {item.reply && <p className={s.reply}>{item.reply}</p>}
              </div>
            ) : (
              <span className={s.reading}>{t.reading}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

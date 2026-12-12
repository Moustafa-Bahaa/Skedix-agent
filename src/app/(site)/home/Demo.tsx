"use client";

import { useEffect, useState } from "react";
import s from "./home.module.css";

type Outcome = "auto" | "draft" | "owner" | "closed";

interface Item {
  who: string;
  net: "ig" | "fb";
  text: string;
  outcome: Outcome;
  reply?: string;
}

/** A scripted inbox: each comment arrives, gets read, then lands where Skedix would put it. */
const SCRIPT: Item[] = [
  { who: "mariam.designs", net: "ig", text: "الكورس ده مناسب للمبتدئين؟", outcome: "auto", reply: "أيوه، بيبدأ من الصفر خالص 🙌 اللينك في البايو." },
  { who: "Ahmed Samir", net: "fb", text: "1", outcome: "closed" },
  { who: "nour_eldin", net: "ig", text: "طلبت من أسبوع ولسه موصلش", outcome: "owner" },
  { who: "Hana Adel", net: "fb", text: "الأسعار كام؟", outcome: "draft", reply: "الأسعار تبدأ من 450 جنيه، ابعتلنا رسالة ونقولك التفاصيل." },
  { who: "omar.codes", net: "ig", text: "شغل عالي جدًا 🔥", outcome: "auto", reply: "تسلم يا عمر ❤️" },
  { who: "Salma Hosny", net: "fb", text: "محتاجين مصمم فريلانس، ممكن نتكلم؟", outcome: "owner" },
];

const LABEL: Record<Outcome, string> = {
  auto: "المساعد رد لوحده",
  draft: "الرد جاهز، مستني موافقتك",
  owner: "محتاجك إنت",
  closed: "اتقفل لوحده",
};

export default function Demo() {
  const [shown, setShown] = useState<{ item: Item; key: number; read: boolean }[]>([]);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setShown(SCRIPT.slice(0, 4).map((item, i) => ({ item, key: i, read: true })));
      return;
    }
    let n = 0;
    const timers: number[] = [];
    const add = () => {
      const key = n;
      const item = SCRIPT[n % SCRIPT.length];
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
  }, []);

  return (
    <div className={s.demo} aria-label="مثال على صندوق الوارد" role="img">
      <div className={s.demoHead}>
        <span>صندوق الوارد</span>
        <span className={s.live}>بيشتغل دلوقتي</span>
      </div>
      <ul className={s.demoList}>
        {shown.map(({ item, key, read }) => (
          <li key={key} className={s.demoItem}>
            <div className={s.demoTop}>
              <span className={`${s.av} ${s[item.net]}`}>{item.who.replace(/[^\p{L}]/gu, "").charAt(0).toUpperCase()}</span>
              <b>{item.who}</b>
              <span className={`${s.net} ${s[item.net]}`}>{item.net === "ig" ? "إنستجرام" : "فيسبوك"}</span>
            </div>
            <p className={s.demoText}>{item.text}</p>
            {read ? (
              <div className={s.demoOut}>
                <span className={`${s.chip} ${s[item.outcome]}`}>{LABEL[item.outcome]}</span>
                {item.reply && <p className={s.reply}>{item.reply}</p>}
              </div>
            ) : (
              <span className={s.reading}>بيقرا الكومنت…</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

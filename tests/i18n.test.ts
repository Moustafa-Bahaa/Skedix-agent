import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dirOf, isLocale, plural } from "../src/i18n";
import { formatFor } from "../src/i18n/format";

const ar = formatFor("ar");
const en = formatFor("en");
/** Marks of direction that Intl adds are invisible. */
const seen = (s: string) => s.replace(/[\u200e\u200f\u061c]/g, "").replace(/[\u00a0\u202f]/g, " ");

describe("numbers and times", () => {
  it("use the digits 0-9 in both languages", () => {
    for (const f of [ar, en]) for (const s of [f.num(2978), f.percent(0.853), f.seconds(75), f.money(1250, "EGP"), f.dateTime("2026-12-27T18:05:00Z"), f.day("2026-12-27T18:05:00Z"), f.clock("2026-12-27T18:05:00Z")]) {
      expect(s).toMatch(/[0-9]/);
      expect(s).not.toMatch(/[٠-٩]/);
    }
    expect([ar.num(2978), en.num(2978), ar.percent(0.853), en.percent(null)]).toEqual(["2,978", "2,978", "85%", "—"]);
  });
  it("tell money in its own currency, and don't fail on one that isn't", () => {
    expect(seen(ar.money(1250, "EGP"))).toContain("ج.م");
    expect(seen(en.money(99.5, "USD"))).toBe("USD 99.50");
    expect(en.money(5, "??")).toBe("5 ??");
  });
  it("follow Cairo's days", () => {
    expect(seen(en.day("2026-12-27T22:30:00Z"))).toBe("28 December 2026");
    expect(seen(en.clock("2026-12-27T18:05:00Z"))).toMatch(/^8:05 pm$/i);
  });
  it("say how long ago", () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    const back = (h: number) => new Date(now - h * 3600_000).toISOString();
    expect([0.001, 0.5, 5, 30, 80].map((h) => ar.ago(back(h), now)).map(seen)).toEqual(["دلوقتي", "30 د", "5 س", "أمس", "24 ديسمبر"]);
    expect([0.5, 30].map((h) => en.ago(back(h), now))).toEqual(["30m", "yesterday"].map((x) => x.replace("30m", "30 m")));
    expect(en.ago(back(47), now)).not.toBe("yesterday");
  });
});

describe("languages", () => {
  it("count the Arabic way", () => {
    const say = (n: number) => plural("ar", n, { zero: "مفيش", one: "محادثة", two: "محادثتين", few: "# محادثات", other: "# محادثة" });
    expect([0, 1, 2, 5, 11, 100, 2978].map(say)).toEqual(["مفيش", "محادثة", "محادثتين", "5 محادثات", "11 محادثة", "100 محادثة", "2,978 محادثة"]);
  });
  it("know their direction, and nothing else is a language", () => expect([dirOf("ar"), dirOf("en"), isLocale("en"), isLocale("fr"), isLocale(undefined)]).toEqual(["rtl", "ltr", true, false, false]));

  it("no screen has words of its own: they are all in i18n/text", () => {
    /** The legal pages have both languages in them by law; the rest is data, not words for the reader. */
    const known = ["app/legal.tsx", "app/(site)/privacy/page.tsx", "app/(site)/terms/page.tsx", "app/(site)/data-deletion/page.tsx", "app/manifest.ts"];
    const data = /ATTACHMENT = "|NO_TEXT = "|لينك\\nlink|name: "العربية"|\[،,|، "|join\("، "\)/;
    const src = path.join(process.cwd(), "src");
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /^(app|ui)\/.*\.tsx?$/.test(f) && !f.startsWith("app/api/") && !known.includes(f));
    expect(files.length).toBeGreaterThan(60);
    const plain = (f: string) => readFileSync(path.join(src, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "");
    expect(files.flatMap((f) => plain(f).split("\n").filter((l) => /[ء-ي]/.test(l) && !data.test(l)).map((l) => `${f}: ${l.trim()}`))).toEqual([]);
  });

  const dir = path.join(process.cwd(), "src/i18n/text");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  it.each(files)("%s: English has no Arabic in it, and nothing is empty", async (f) => {
    const all = Object.values(await import(path.join(dir, f))) as { ar: unknown; en: unknown }[];
    const walk = (x: unknown, at: string, arabic: boolean): void => {
      if (typeof x === "string") {
        expect(x.trim(), at).not.toBe("");
        if (!arabic) expect(x, at).not.toMatch(/[ء-ي]/);
      } else if (typeof x === "function") {
        if (!arabic) expect(String(x), at).not.toMatch(/[ء-ي]/);
      } else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, `${at}.${k}`, arabic);
    };
    for (const t of all) {
      walk(t.ar, "ar", true);
      walk(t.en, "en", false);
      const keys = (x: unknown): string[] => (x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => [k, ...keys(v).map((s) => `${k}.${s}`)]) : []);
      expect(keys(t.en).sort()).toEqual(keys(t.ar).sort());
    }
    expect(readFileSync(path.join(dir, f), "utf8")).not.toMatch(/[٠-٩]/);
  });
});

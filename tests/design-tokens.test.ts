import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND } from "../src/ui/brand";

/** The visual foundation (src/ui/tokens.css): used everywhere, readable, and served by us alone. */

const read = (f: string) => readFileSync(path.join(process.cwd(), "src", f), "utf8");
const plain = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = new Map([...plain(read("ui/tokens.css")).split("@media")[0].split(":root:lang")[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const sheets = ["app/globals.css", "app/(site)/home/home.module.css", "ui/ui.module.css", "app/(app)/_shell/shell.module.css", "app/(app)/overview/overview.module.css", "app/(app)/inbox/inbox.module.css", "app/(app)/agent/agent.module.css", "app/(app)/approvals/approvals.module.css", "app/(app)/knowledge/knowledge.module.css", "app/(app)/settings/settings.module.css", "app/(app)/captions/studio.module.css", "app/(app)/reports/reports.module.css"];

/** A colour by its token, through any token it points to. */
function color(name: string): string {
  const v = tokens.get(`--color-${name}`) ?? "";
  const to = v.match(/^var\(--color-([\w-]+)\)$/);
  return to ? color(to[1]) : v;
}
const light = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
function contrast(a: string, b: string): number {
  const [x, y] = [light(color(a)), light(color(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("the approved identity", () => {
  it("keeps its four colours", () => {
    expect([color("primary"), color("text"), color("bg"), color("border")]).toEqual(["#175e4b", "#102a24", "#f6f7f5", "#e5eae6"]);
  });
  it("is the same in the icon, the installed app and the status bar", () => {
    expect(BRAND).toEqual({ primary: color("primary"), onPrimary: color("on-primary"), background: color("bg") });
    for (const f of ["app/layout.tsx", "app/manifest.ts", "app/icon.tsx", "app/apple-icon.tsx"]) {
      expect(read(f), f).toContain("BRAND.");
      expect(read(f), f).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
});

describe("contrast (WCAG 2.2 AA)", () => {
  it("words can be read on everything they are put on", () => {
    const pairs: [string, string][] = [
      ...["text", "text-secondary", "text-muted", "primary", "error"].flatMap((t) => ["bg", "surface", "surface-sunk", "fill", "primary-soft"].map((b): [string, string] => [t, b])),
      ...["success", "warning", "error", "info", "facebook", "instagram", "praise"].flatMap((t): [string, string][] => [[t, `${t}-soft`], [t, "surface"]]),
      ...["primary", "primary-hover", "primary-active"].flatMap((b): [string, string][] => [["on-primary", b], ["on-primary-muted", b]]),
      ["on-primary", "warning"],
    ];
    for (const [t, b] of pairs) expect(contrast(t, b), `${t} on ${b}`).toBeGreaterThanOrEqual(4.5);
  });
  it("the edge of a field and the focus ring can be seen; the light border can't, and is never a field's edge", () => {
    for (const c of ["control", "focus"]) for (const b of ["bg", "surface"]) expect(contrast(c, b), `${c} on ${b}`).toBeGreaterThanOrEqual(3);
    expect(contrast("border", "surface")).toBeLessThan(3);
    const css = sheets.map((f) => plain(read(f))).join("\n");
    const fields = [...css.matchAll(/([^{}]*(?:\.input|\.search|\.field input)[^{}]*)\{([^}]*)\}/g)].filter((m) => /border(?:-color)?:/.test(m[2]) && !/disabled/.test(m[1]) && !/border: 0/.test(m[2]));
    expect(fields.length).toBeGreaterThan(4);
    for (const [, name, body] of fields) expect(body, name.trim()).toMatch(/--color-(?:control|primary|text-muted|error)\)/);
  });
});

describe("one source", () => {
  it("no stylesheet has a colour, a text size, a weight or a corner of its own", () => {
    for (const f of sheets) {
      const css = plain(read(f)).replace(/url\("data:[^"]*"\)/g, "");
      expect(css.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi) ?? [], f).toEqual([]);
      expect(css.match(/font-size:\s*[\d.]+[a-z]+|font-weight:\s*\d+|line-height:\s*[\d.]+|border-radius:\s*[\d.]+px/g) ?? [], f).toEqual([]);
      expect(css.match(/box-shadow:(?!\s*(?:var\(|none|inset|0 0 0 ))[^;]*/g) ?? [], f).toEqual([]);
    }
  });
  it("every token that is used exists", () => {
    const local = new Set(["--max", "--font-inter", "--font-plex-arabic"]);
    const files = (readdirSync(path.join(process.cwd(), "src"), { recursive: true }) as string[]).filter((f) => /\.(css|tsx)$/.test(f));
    const used = files.flatMap((f) => [...read(f).matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(300);
    expect([...new Set(used)].filter((t) => !tokens.has(t) && !local.has(t))).toEqual([]);
  });
});

describe("the fonts", () => {
  it("come from us, with their licences, and in every weight the tokens name", () => {
    const loader = read("ui/fonts/index.ts");
    const files = [...loader.matchAll(/"\.\/([\w-]+\.woff2)"/g)].map((m) => m[1]);
    expect(files).toHaveLength(4);
    for (const f of files) expect(existsSync(path.join(process.cwd(), "src/ui/fonts", f)), f).toBe(true);
    for (const f of ["LICENSE-Inter.txt", "LICENSE-IBM-Plex-Sans-Arabic.txt"]) expect(read(`ui/fonts/${f}`)).toContain("SIL OPEN FONT LICENSE Version 1.1");
    const weights = [...tokens].filter(([k]) => k.startsWith("--weight-")).map(([, v]) => v);
    expect(weights).toEqual(["400", "500", "600"]);
    for (const w of weights) expect(loader).toContain(`arabic-${w}-normal`);
  });
  it("nothing asks Google for one", () => {
    const all = (readdirSync(path.join(process.cwd(), "src"), { recursive: true }) as string[]).filter((f) => /\.(css|tsx?)$/.test(f));
    expect(all.filter((f) => /fonts\.g(?:oogleapis|static)\.com|next\/font\/google/.test(read(f)))).toEqual([]);
  });
});

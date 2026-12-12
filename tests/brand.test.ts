import { describe, expect, it } from "vitest";
import { brandToPrompt, loadBrand } from "../src/lib/brand";

describe("brand config", () => {
  it("loads config/brand.bbcode.json", () => {
    const b = loadBrand("bbcode");
    expect(b.name).toBe("BBCode");
    expect(brandToPrompt(b)).toContain("<faqs>");
  });
  it("rejects path tricks", () => expect(() => loadBrand("../x")).toThrow());
});

import { isWordless, matchesAutomation } from "../src/lib/brand";
describe("Business Suite keywords and wordless comments", () => {
  const kw = ["iDroid", "1", "لينك", "اللينك", "code", "كود"];
  it("matches a keyword anywhere in the comment, as a whole word", () => {
    for (const t of ["1", "١", "عايز اللينك", "ممكن لينك؟", "Idroid ده بجد؟", "ابعت الكود"]) {
      if (t === "ابعت الكود") expect(matchesAutomation(t, kw)).toBe(false);
      else expect(matchesAutomation(t, kw)).toBe(true);
    }
  });
  it("does not match parts of words", () => {
    expect(matchesAutomation("12", kw)).toBe(false);
    expect(matchesAutomation("لينكات", kw)).toBe(false);
  });
  it("closes only comments with no words when on", () => {
    const on = { noWords: true, keywords: [], waitMinutes: 10 };
    expect(isWordless("❤️ 1", on)).toBe(true);
    expect(isWordless("حلو", on)).toBe(false);
    expect(isWordless("1", { ...on, noWords: false })).toBe(false);
  });
});

import { matchKey, matchQuickReply } from "../src/lib/brand";
describe("quick replies", () => {
  const rule = { id: "a", enabled: true, triggers: ["1", "2", "لينك"], noWords: false, replies: ["ابعت لينك يا {name}"] };
  it("reads Arabic digits, spaces, punctuation and emoji away", () => {
    expect(matchKey(" ١ 🔥!")).toBe("1");
    expect(matchKey("Link ")).toBe("link");
    expect(matchKey("ليييينك")).toBe("لينك");
  });
  it("matches exact triggers only", () => {
    for (const t of ["1", "١", "1 ", " 2🔥", "لينك!", "لينك 🙏"]) expect(matchQuickReply(t, [rule])?.id).toBe("a");
    for (const t of ["12", "ازاي انزله", "❤️", "انا جربت لينك امبارح ومش شغال خالص"]) expect(matchQuickReply(t, [rule])).toBeNull();
  });
  it("matches short comments that contain a trigger word", () => {
    for (const t of ["٢ 2", "1 نجرب", "ممكن لينك", "1 ❤️ تسلم"]) expect(matchQuickReply(t, [rule])?.id).toBe("a");
  });
  it("can catch every comment with no words", () => expect(matchQuickReply("❤️", [{ ...rule, noWords: true }])?.id).toBe("a"));
  it("skips disabled rules and rules with no reply", () => {
    expect(matchQuickReply("1", [{ ...rule, enabled: false }])).toBeNull();
    expect(matchQuickReply("1", [{ ...rule, replies: [" "] }])).toBeNull();
  });
});

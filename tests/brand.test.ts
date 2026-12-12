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

import { skipReason } from "../src/lib/brand";
describe("skipReason", () => {
  const rules = { noWords: true, keywords: ["لينك", "Link"] };
  it("closes comments with no words", () => {
    for (const t of ["1", "٢", "❤️", "🔥🔥", "1 !"]) expect(skipReason(t, rules)).toBe("no words to answer");
  });
  it("closes exact keyword comments only", () => {
    expect(skipReason("لينك", rules)).toBe("handled by another automation");
    expect(skipReason(" link! ", rules)).toBe("handled by another automation");
    expect(skipReason("ممكن اللينك", rules)).toBeNull();
    expect(skipReason("ازاي انزله", rules)).toBeNull();
  });
  it("can be turned off", () => expect(skipReason("1", { noWords: false, keywords: [] })).toBeNull());
});

import { matchKey, matchQuickReply } from "../src/lib/brand";
describe("quick replies", () => {
  const rule = { id: "a", enabled: true, triggers: ["1", "2", "لينك"], noWords: false, replies: ["ابعت لينك يا {name}"] };
  it("reads Arabic digits, spaces, punctuation and emoji away", () => {
    expect(matchKey(" ١ 🔥!")).toBe("1");
    expect(matchKey("Link ")).toBe("link");
  });
  it("matches exact triggers only", () => {
    for (const t of ["1", "١", "1 ", " 2🔥", "لينك!", "لينك 🙏"]) expect(matchQuickReply(t, [rule])?.id).toBe("a");
    for (const t of ["12", "ممكن لينك", "ازاي انزله", "❤️"]) expect(matchQuickReply(t, [rule])).toBeNull();
  });
  it("can catch every comment with no words", () => expect(matchQuickReply("❤️", [{ ...rule, noWords: true }])?.id).toBe("a"));
  it("skips disabled rules and rules with no reply", () => {
    expect(matchQuickReply("1", [{ ...rule, enabled: false }])).toBeNull();
    expect(matchQuickReply("1", [{ ...rule, replies: [" "] }])).toBeNull();
  });
});

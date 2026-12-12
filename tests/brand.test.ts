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

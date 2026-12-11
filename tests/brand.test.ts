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

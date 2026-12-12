import { describe, expect, it } from "vitest";
import { BrandProfileSchema } from "../src/lib/brand";
import type { Classification } from "../src/lib/ai/comments";
import { decide, violatesBrand } from "../src/lib/policy";

const brand = BrandProfileSchema.parse({
  id: "t",
  name: "T",
  description: "d",
  audience: "a",
  voice: ["v"],
  language: "ar",
  bannedWords: ["كلمة"],
  faqs: [{ id: "f1", question: "q", answer: "a" }],
});

const cls = (o: Partial<Classification>): Classification => ({
  category: "praise",
  faqId: null,
  mentionsMoneyOrPromise: false,
  isHostile: false,
  confidence: 0.95,
  reason: "",
  ...o,
});

const on = { autoReplyEnabled: true, autoRepliesLastHour: 0, replyConfidence: 0.95 };

describe("decide", () => {
  it("closes only clear spam (links, phone numbers)", () => {
    expect(decide(cls({ category: "spam" }), brand, { ...on, text: "اربح 500$ يوميا bit.ly/xyz" }).action).toBe("ignore");
    expect(decide(cls({ category: "spam" }), brand, { ...on, text: "كلمني 01012345678" }).action).toBe("ignore");
  });
  it("lets the owner decide on anything else the model calls spam", () => {
    expect(decide(cls({ category: "spam" }), brand, { ...on, text: "سيرته" }).action).toBe("needs_approval");
    expect(decide(cls({ category: "spam" }), brand, on).action).toBe("needs_approval");
  });
  it("never answers complaints or job requests", () => {
    expect(decide(cls({ category: "complaint" }), brand, on).action).toBe("notify_only");
    expect(decide(cls({ category: "job_request" }), brand, on).action).toBe("notify_only");
    expect(decide(cls({ isHostile: true }), brand, on).action).toBe("notify_only");
  });
  it("holds anything about money or promises", () =>
    expect(decide(cls({ mentionsMoneyOrPromise: true }), brand, on).action).toBe("needs_approval"));
  it("holds everything when auto-reply is off", () =>
    expect(decide(cls({}), brand, { ...on, autoReplyEnabled: false }).action).toBe("needs_approval"));
  it("auto-replies to confident praise", () => expect(decide(cls({}), brand, on).action).toBe("auto_reply"));
  it("auto-replies to a matched faq only", () => {
    expect(decide(cls({ category: "faq", faqId: "f1" }), brand, on).action).toBe("auto_reply");
    expect(decide(cls({ category: "faq", faqId: null }), brand, on).action).toBe("needs_approval");
  });
  it("holds technical questions", () =>
    expect(decide(cls({ category: "question" }), brand, on).action).toBe("needs_approval"));
  it("holds low confidence", () => {
    expect(decide(cls({ confidence: 0.5 }), brand, on).action).toBe("needs_approval");
    expect(decide(cls({}), brand, { ...on, replyConfidence: 0.5 }).action).toBe("needs_approval");
  });
  it("respects the hourly cap", () =>
    expect(decide(cls({}), brand, { ...on, autoRepliesLastHour: 20 }).action).toBe("needs_approval"));
});

describe("violatesBrand", () => {
  it("catches banned words and links", () => {
    expect(violatesBrand("فيها كلمة ممنوعة", brand)).toMatch(/banned/);
    expect(violatesBrand("شوف https://x.y", brand)).toMatch(/link/);
    expect(violatesBrand("شكراً يا صاحبي", brand)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { canReplyPrivately } from "../src/lib/agent";
import { decryptSecret, encryptSecret } from "../src/lib/crypto";
import { parseStartCommand } from "../src/lib/telegram";
import { initialOf, timeAgo } from "../src/app/(app)/inbox/labels";
import { brandOf } from "../src/lib/brand";

describe("24-hour reply window for private messages", () => {
  const now = Date.parse("2026-12-11T20:00:00Z");
  it("allows a reply within 24 hours", () => expect(canReplyPrivately("2026-12-11T00:00:00Z", now)).toBe(true));
  it("blocks after 24 hours or with no inbound message", () => {
    expect(canReplyPrivately("2026-12-10T19:59:00Z", now)).toBe(false);
    expect(canReplyPrivately(null, now)).toBe(false);
  });
});

describe("token encryption", () => {
  const key = "a".repeat(40);
  it("round-trips and uses a fresh IV each time", () => {
    const a = encryptSecret("EAAB-token", key);
    const b = encryptSecret("EAAB-token", key);
    expect(a).not.toBe(b);
    expect(a.startsWith("v1.")).toBe(true);
    expect(decryptSecret(a, key)).toBe("EAAB-token");
  });
  it("fails with the wrong key or a tampered value", () => {
    const a = encryptSecret("EAAB-token", key);
    expect(() => decryptSecret(a, "b".repeat(40))).toThrow();
    const parts = a.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("A") ? "BB" : "AA");
    expect(() => decryptSecret(parts.join("."), key)).toThrow();
  });
});

describe("Telegram /start", () => {
  it("reads the link code", () => {
    expect(parseStartCommand({ message: { chat: { id: 42 }, text: "/start abc_DEF-1" } })).toEqual({ chatId: "42", code: "abc_DEF-1" });
    expect(parseStartCommand({ message: { chat: { id: 42 }, text: "/start" } })).toEqual({ chatId: "42", code: null });
  });
  it("ignores other messages", () => {
    expect(parseStartCommand({ message: { chat: { id: 42 }, text: "hello" } })).toBeNull();
    expect(parseStartCommand(null)).toBeNull();
  });
});

describe("inbox labels", () => {
  it("picks the first letter of a name", () => {
    expect(initialOf("yousef.dev")).toBe("Y");
    expect(initialOf("سارة علي")).toBe("س");
    expect(initialOf(null)).toBe("؟");
  });
  it("formats recent times", () => {
    const now = Date.parse("2026-12-11T20:00:00Z");
    expect(timeAgo("2026-12-11T19:57:00Z", now)).toBe("3 د");
    expect(timeAgo("2026-12-11T18:00:00Z", now)).toBe("2 س");
    expect(timeAgo("2026-12-10T12:00:00Z", now)).toBe("أمس");
  });
});

describe("brand profile per workspace", () => {
  it("fills defaults for a new workspace", () => {
    const b = brandOf({ slug: "acme", name: "Acme", brand: {} });
    expect(b).toMatchObject({ id: "acme", name: "Acme", voice: [], faqs: [] });
    expect(b.autoReply.categories).toEqual(["praise", "faq"]);
  });
});

import { personalizeReply } from "../src/lib/agent";
describe("personalizeReply", () => {
  it("puts the name in, or drops the placeholder cleanly", () => {
    expect(personalizeReply("ابعت لينك يا {name} 👌", "mona")).toBe("ابعت لينك يا mona 👌");
    expect(personalizeReply("تمام {name}، ابعت لينك", null)).toBe("تمام، ابعت لينك");
  });
});

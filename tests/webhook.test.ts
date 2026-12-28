import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ATTACHMENT_TEXT } from "../src/lib/meta/adapters/shared";
import { readWebhook, verifySignature } from "../src/lib/meta/webhook";
import type { IncomingComment, IncomingMessage } from "../src/shared/types";

describe("verifySignature", () => {
  const body = '{"a":1}';
  const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
  it("accepts a valid signature", () => expect(verifySignature(body, sig, "secret")).toBe(true));
  it("rejects a wrong one", () => {
    expect(verifySignature(body, sig, "other")).toBe(false);
    expect(verifySignature(body, null, "secret")).toBe(false);
    expect(verifySignature(body, "sha256=abc", "secret")).toBe(false);
  });
});

describe("readWebhook: comments", () => {
  it("reads a new Facebook comment and skips the page's own", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "PAGE",
          changes: [
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                comment_id: "1_2",
                post_id: "PAGE_9",
                parent_id: "PAGE_9",
                message: "تسلم ايدك",
                from: { id: "U1", name: "Ali" },
                created_time: 1765400000,
              },
            },
            {
              field: "feed",
              value: { item: "comment", verb: "add", comment_id: "1_3", post_id: "PAGE_9", message: "شكراً", from: { id: "PAGE" } },
            },
            { field: "feed", value: { item: "comment", verb: "edited", comment_id: "1_4", post_id: "PAGE_9", message: "x" } },
            { field: "feed", value: { item: "reaction", verb: "add", post_id: "PAGE_9" } },
          ],
        },
      ],
    };
    const out = readWebhook(payload).events as IncomingComment[];
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "comment", platform: "facebook", accountId: "PAGE", externalId: "1_2", parentId: null, authorName: "Ali" });
  });

  it("keeps the parent of a reply so it joins the top comment's thread", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "PAGE",
          changes: [
            { field: "feed", value: { item: "comment", verb: "add", comment_id: "1_5", post_id: "PAGE_9", parent_id: "1_2", message: "وأنا كمان", from: { id: "U2" } } },
          ],
        },
      ],
    };
    expect((readWebhook(payload).events[0] as IncomingComment).parentId).toBe("1_2");
  });

  it("reads an Instagram comment and skips the account's own", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "IGU",
          changes: [
            { field: "comments", value: { id: "c1", text: "عايز الملف", from: { id: "X", username: "sara" }, media: { id: "m1" } } },
            { field: "comments", value: { id: "c2", text: "رد", from: { id: "IGU", username: "bb_code_" }, media: { id: "m1" } } },
          ],
        },
      ],
    };
    const out = readWebhook(payload).events as IncomingComment[];
    expect(out.map((c) => c.externalId)).toEqual(["c1"]);
    expect(out[0]).toMatchObject({ platform: "instagram", accountId: "IGU", postId: "m1", authorName: "sara" });
  });

  it("ignores junk", () => {
    expect(readWebhook(null).events).toEqual([]);
    expect(readWebhook({ object: "page" }).events).toEqual([]);
    expect(readWebhook({ object: "whatsapp_business_account", entry: [{ id: "1" }] }).events).toEqual([]);
  });
});

describe("readWebhook: private messages", () => {
  it("reads an inbound Messenger message", () => {
    const payload = {
      object: "page",
      entry: [{ id: "PAGE", messaging: [{ sender: { id: "PSID1" }, recipient: { id: "PAGE" }, timestamp: 1765400000000, message: { mid: "m.1", text: "ممكن السعر؟" } }] }],
    };
    const [m] = readWebhook(payload).events as IncomingMessage[];
    expect(m).toMatchObject({ type: "message", platform: "facebook", accountId: "PAGE", contactId: "PSID1", messageId: "m.1", fromPage: false });
    expect(m.createdAt).toBe(new Date(1765400000000).toISOString());
  });

  it("marks echoes as sent by the page, with the other person as contact", () => {
    const payload = {
      object: "instagram",
      entry: [{ id: "IGU", messaging: [{ sender: { id: "IGU" }, recipient: { id: "IGSID9" }, timestamp: 1765400000000, message: { mid: "m.2", text: "أهلا", is_echo: true } }] }],
    };
    const [m] = readWebhook(payload).events as IncomingMessage[];
    expect(m).toMatchObject({ platform: "instagram", contactId: "IGSID9", fromPage: true });
  });

  it("turns attachments into a placeholder and skips deleted or empty messages", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "PAGE",
          messaging: [
            { sender: { id: "P" }, recipient: { id: "PAGE" }, timestamp: 1765400000000, message: { mid: "a", attachments: [{ type: "image" }] } },
            { sender: { id: "P" }, recipient: { id: "PAGE" }, message: { mid: "b", is_deleted: true } },
            { sender: { id: "P" }, recipient: { id: "PAGE" }, message: { mid: "c" } },
            { sender: { id: "P" }, recipient: { id: "PAGE" }, read: { watermark: 1 } },
          ],
        },
      ],
    };
    const out = readWebhook(payload).events as IncomingMessage[];
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe(ATTACHMENT_TEXT);
  });
});

describe("private-message envelope safety", () => {
  const timestamp = 1765400000000;
  const good = { sender: { id: "CONTACT" }, recipient: { id: "ACCOUNT" }, timestamp, message: { mid: "m1", text: "hello" } };
  const read = (platform: "page" | "instagram", item: object) => readWebhook({ object: platform, entry: [{ id: "ACCOUNT", messaging: [item] }] });
  for (const platform of ["page", "instagram"] as const) {
    it(`${platform}: rejects missing, malformed, seconds and far-future times`, () => {
      for (const time of [undefined, null, 0, -1, true, {}, 1765400000, "1765400000", "junk", 1765400000000.5, "1.7654e12", Date.now() + 172800000]) {
        const r = read(platform, { ...good, timestamp: time });
        expect(r.events).toEqual([]);
        expect(r.invalid[0]).toMatchObject({ reason: expect.stringContaining("time"), raw: null });
      }
      for (const time of [timestamp, String(timestamp)]) expect(read(platform, { ...good, timestamp: time }).events[0]).toMatchObject({ createdAt: new Date(timestamp).toISOString() });
    });
    it(`${platform}: rejects ambiguous routing and inconsistent echoes`, () => {
      for (const item of [
        { ...good, recipient: { id: "OTHER" } },
        { ...good, sender: { id: "ACCOUNT" } },
        { ...good, message: { ...good.message, is_echo: true } },
        { ...good, message: { ...good.message, is_echo: "false" } },
        { ...good, sender: { id: "ACCOUNT" }, recipient: { id: "CONTACT" }, message: { ...good.message, is_echo: false } },
      ]) {
        const r = read(platform, item);
        expect(r.events).toEqual([]);
        expect(r.invalid[0]).toMatchObject({ raw: null });
      }
      expect(read(platform, { ...good, recipient: { id: "OTHER" } }).invalid[0].externalId).toBeNull();
      expect(read(platform, { ...good, message: { ...good.message, is_echo: false } }).events[0]).toMatchObject({ fromPage: false, contactId: "CONTACT" });
      for (const message of [good.message, { ...good.message, is_echo: true }]) {
        expect(read(platform, { ...good, sender: { id: "ACCOUNT" }, recipient: { id: "CONTACT" }, message }).events[0]).toMatchObject({ fromPage: true, contactId: "CONTACT" });
      }
    });
  }
});

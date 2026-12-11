import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseCommentEvents, verifySignature } from "../src/lib/meta/webhook";

const own = { pageId: "PAGE", igUserId: "IGU", igUsername: "bb_code_" };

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

describe("parseCommentEvents", () => {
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
    const out = parseCommentEvents(payload, own);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ platform: "facebook", externalId: "1_2", parentId: null, authorName: "Ali" });
  });

  it("reads an Instagram comment and skips the account's own", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "IGU",
          changes: [
            { field: "comments", value: { id: "c1", text: "عايز الملف", from: { id: "X", username: "sara" }, media: { id: "m1" } } },
            { field: "comments", value: { id: "c2", text: "رد", from: { id: "Y", username: "BB_CODE_" }, media: { id: "m1" } } },
          ],
        },
      ],
    };
    const out = parseCommentEvents(payload, own);
    expect(out.map((c) => c.externalId)).toEqual(["c1"]);
    expect(out[0].postId).toBe("m1");
  });

  it("ignores junk", () => {
    expect(parseCommentEvents(null, own)).toEqual([]);
    expect(parseCommentEvents({ object: "page" }, own)).toEqual([]);
  });
});

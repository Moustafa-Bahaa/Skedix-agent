import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { errorText, errors } from "../src/i18n/text/errors";
import { apiError } from "../src/lib/auth";
import { AppError, ConflictError, ERROR_CODES, NotFoundError, PlatformError } from "../src/shared/errors";

const body = async (e: unknown) => {
  const res = apiError(e);
  return [res.status, await res.json()];
};

describe("the codes of errors", () => {
  it("come beside the sentence, which stays as it was", async () => {
    expect(await body(new NotFoundError())).toEqual([404, { error: "مش موجود، أو مش تبع مساحة العمل دي", code: "not_found" }]);
    expect(await body(new ConflictError("حد سبقك"))).toEqual([409, { error: "حد سبقك", code: "conflict" }]);
    expect(await body(new AppError(422, "x", "notes_limit", { max: 50 }))).toEqual([422, { error: "x", code: "notes_limit", params: { max: 50 } }]);
    expect(await body(new PlatformError("no", { permission: true }))).toEqual([502, { error: "الحساب محتاج يتربط تاني من الحسابات المربوطة.", code: "platform_permission" }]); // but not the platform's own words
  });
  it("a fault of ours keeps its details to itself", async () => {
    const [status, json] = (await body(new Error("password=1"))) as [number, { error: string; code: string }];
    expect([status, json.code]).toEqual([500, "internal"]);
    expect(JSON.stringify(json)).not.toContain("password");
  });
  it("each has words in both languages, and none has words without a code", () => {
    for (const l of ["ar", "en"] as const) {
      expect(Object.keys(errors[l]).sort()).toEqual([...ERROR_CODES, "network"].sort());
      for (const code of ERROR_CODES) expect(errorText(l, { code, params: { max: 5, name: "صفحتي" } })).not.toMatch(/undefined/);
    }
  });
  it("every route that answers with an error says its code", () => {
    const dir = path.join(process.cwd(), "src/app/api");
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts") && !f.startsWith("cron"));
    const bare = files.flatMap((f) => [...readFileSync(path.join(dir, f), "utf8").matchAll(/(?:json|back)\(\{ error:[^\n]*/g)].map((m) => `${f}: ${m[0]}`)).filter((l) => !/\bcode\b/.test(l));
    expect(bare).toEqual([]);
  });
});

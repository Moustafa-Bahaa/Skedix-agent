import { afterEach, describe, expect, it, vi } from "vitest";
import { cx } from "../src/ui/cx";
import { request, RequestError } from "../src/ui/request";
import { initial } from "../src/ui/Tag";

const answer = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
const failure = (p: Promise<unknown>) => p.then(() => null, (e) => e as RequestError);
afterEach(() => vi.unstubAllGlobals());

describe("calls from the browser to our API", () => {
  it("send JSON, and give back what was answered", async () => {
    answer(200, '{"ok":true}');
    expect(await request("/api/x", { a: 1 }, "PUT")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("/api/x", { method: "PUT", headers: { "content-type": "application/json" }, body: '{"a":1}' });
  });
  it("send no body when there is none", async () => {
    answer(200, "{}");
    await request("/api/x", null, "DELETE");
    expect(fetch).toHaveBeenCalledWith("/api/x", { method: "DELETE" });
  });
  it("say why they failed, with the code when there is one", async () => {
    answer(409, '{"error":"حد سبقك","code":"conflict"}');
    expect(await failure(request("/api/x", {}))).toMatchObject({ message: "حد سبقك", status: 409, code: "conflict" });
  });
  it("still say something when the answer isn't JSON, or never comes", async () => {
    answer(502, "<html>");
    expect((await failure(request("/api/x", {})))?.message).toBeTruthy();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const e = await failure(request("/api/x", {}));
    expect(e).toMatchObject({ status: 0, code: "network" });
    expect(e?.message).not.toContain("fetch");
  });
});

describe("small parts", () => {
  it("the letter of a name skips signs and emoji", () => {
    expect([initial("sara"), initial("✨ منى"), initial("@_ali"), initial("123"), initial(null)]).toEqual(["S", "م", "A", "?", "?"]);
  });
  it("class names leave out what isn't there", () => expect(cx("a", false, undefined, "b")).toBe("a b"));
});

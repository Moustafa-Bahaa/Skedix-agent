import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import "./helpers/world";
import { classifyRequest } from "../src/lib/ai/requests";
import { BrandProfileSchema } from "../src/lib/brand";
import { createOpenAi, strictSchema } from "../src/lib/llm/openai";
import { AiRefusalError, InvalidOutputError } from "../src/lib/llm/types";
import { ClassificationSchema } from "../src/modules/conversations/classification";
import { classifyFailure } from "../src/modules/events/failures";

/** The OpenAI adapter on pretend answers. No key, no network: `transport` takes the place of fetch. */
const Schema = z.object({ category: z.enum(["a", "b"]), note: z.string().nullable(), extra: z.array(z.string()).max(2).optional() });
const args = { purpose: "classify" as const, system: "the rules", prompt: "a made-up message", schema: Schema };
const settings = { apiKey: "test", writerModel: "writer-model", fastModel: "fast-model" };

const answer = (content: object[], o: object = {}) => ({
  id: "r", object: "response", status: "completed", model: "fast-model-2026", incomplete_details: null, error: null, usage: { input_tokens: 120, output_tokens: 30, total_tokens: 150 },
  output: [{ type: "reasoning", id: "x", summary: [] }, { type: "message", id: "m", role: "assistant", status: "completed", content }], ...o,
});
const says = (x: unknown) => [{ type: "output_text", text: typeof x === "string" ? x : JSON.stringify(x), annotations: [] }];
function openai(...answers: (() => Response | Promise<Response>)[]) {
  let n = 0;
  const transport = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => answers[Math.min(n++, answers.length - 1)]());
  return { transport, provider: createOpenAi(() => settings, transport as unknown as typeof fetch), sent: () => JSON.parse(String(transport.mock.calls[0][1]!.body)) };
}
const ok = (body: object) => () => Response.json(body);
/** Tells the SDK not to pause before it tries again. */
const fails = (status: number, code = "x") => () => Response.json({ error: { message: "secret words of a customer", code } }, { status, headers: { "retry-after-ms": "1" } });
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("it worked"); }, (e: Error) => e);

describe("what it asks", () => {
  it("strict structured output, from the right model, at the fixed address, and asking that the response is not stored", async () => {
    vi.stubEnv("OPENAI_BASE_URL", "https://elsewhere.test/v1");
    const { provider, transport, sent } = openai(ok(answer(says({ category: "a", note: null, extra: null }))));
    const r = await provider.fast(args);
    vi.unstubAllEnvs();
    expect(String(transport.mock.calls[0][0])).toBe("https://api.openai.com/v1/responses");
    expect(sent()).toMatchObject({ model: "fast-model", instructions: "the rules", input: "a made-up message", store: false, reasoning: { effort: "low" }, text: { format: { type: "json_schema", strict: true, name: "classify" } } });
    expect(r).toEqual({ data: { category: "a", note: null }, model: "fast-model-2026", usage: { input_tokens: 120, output_tokens: 30 } });
  });
  it("the writer model for writing", async () => {
    const { provider, sent } = openai(ok(answer(says({ category: "b", note: "x", extra: ["y"] }))));
    expect((await provider.write(args)).data).toEqual({ category: "b", note: "x", extra: ["y"] });
    expect(sent().model).toBe("writer-model");
  });
  it("a schema strict mode takes: every field required, none beside them, and no limits it may refuse", () => {
    const brand = BrandProfileSchema.parse({ id: "x", name: "x" });
    for (const schema of [Schema, classifyRequest(brand, { platform: "facebook", text: "x" }).schema]) {
      const walk = (n: unknown): void => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (typeof n !== "object" || n === null) return;
        const o = n as Record<string, unknown>;
        if (o.type === "object") expect([o.additionalProperties, o.required]).toEqual([false, Object.keys(o.properties as object)]);
        expect(Object.keys(o).filter((k) => ["minimum", "maximum", "maxItems", "$schema"].includes(k))).toEqual([]);
        Object.values(o).forEach(walk);
      };
      walk(strictSchema(z.toJSONSchema(schema)));
    }
  });
});

describe("what it makes of the answer", () => {
  it.each([
    ["not JSON", says("sorry, here it is")],
    ["another shape", says({ category: "vip", note: null, extra: null })],
    ["nothing", []],
  ])("%s is refused, without repeating it", async (_, content) => {
    const e = await failure(openai(ok(answer(content))).provider.fast(args));
    expect(e).toBeInstanceOf(InvalidOutputError);
    expect(e.message).not.toMatch(/sorry|vip/);
  });
  it("cut off half way is refused, even when what is there could be read", async () => {
    const e = await failure(openai(ok(answer(says({ category: "a", note: null, extra: null }), { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }))).provider.fast(args));
    expect(e).toBeInstanceOf(InvalidOutputError);
  });
  it("a refusal and a content filter are the provider's no: never tried again", async () => {
    for (const body of [answer([{ type: "refusal", refusal: "I can't" }]), answer([], { status: "incomplete", incomplete_details: { reason: "content_filter" } })]) {
      const e = await failure(openai(ok(body)).provider.fast(args));
      expect(e).toBeInstanceOf(AiRefusalError);
      expect(classifyFailure(e).retryable).toBe(false);
    }
  });
  it("a confidence out of range is caught by our own schema, which strict mode no longer limits", async () => {
    const cls = { category: "praise", faqId: null, mentionsMoneyOrPromise: false, isHostile: false, sentiment: null, confidence: 7, reason: "x" };
    const { provider } = openai(ok(answer(says(cls))));
    expect(await failure(provider.fast({ ...args, schema: ClassificationSchema } as never))).toBeInstanceOf(InvalidOutputError);
  });
});

describe("when it fails", () => {
  it("no key or no model: says so, and asks nobody", async () => {
    for (const missing of ["apiKey", "fastModel"]) {
      const transport = vi.fn();
      const e = await failure(createOpenAi(() => ({ ...settings, [missing]: "" }), transport as never).fast(args));
      expect(e).toMatchObject({ errorCode: "not_configured", status: 503 });
      expect(transport).not.toHaveBeenCalled();
    }
  });
  it("too many requests: tries three times in all, then it is a failure worth trying later", async () => {
    const { provider, transport } = openai(fails(429));
    const e = await failure(provider.fast(args));
    expect(transport).toHaveBeenCalledTimes(3);
    expect(classifyFailure(e)).toMatchObject({ kind: "service", retryable: true });
  });
  it("a passing outage is got over", async () => {
    const { provider, transport } = openai(fails(503), ok(answer(says({ category: "a", note: null, extra: null }))));
    expect((await provider.fast(args)).data.category).toBe("a");
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("a wrong key is not tried again", async () => {
    const { provider, transport } = openai(fails(401));
    expect(classifyFailure(await failure(provider.fast(args)))).toMatchObject({ kind: "permission", retryable: false });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("no answer in time counts as a service that may answer later", async () => {
    const e = await failure(openai(() => { throw new Error("request timed out"); }).provider.fast(args));
    expect(classifyFailure(e)).toMatchObject({ kind: "service", retryable: true, message: "OpenAI did not answer in time" });
  });
  it("a call that is stopped ends at once", async () => {
    const stop = new AbortController();
    const hangs = (_: unknown, init?: RequestInit) => new Promise<Response>((_ok, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    const provider = createOpenAi(() => settings, hangs as typeof fetch);
    setTimeout(() => stop.abort(), 20);
    const started = Date.now();
    await failure(provider.fast({ ...args, signal: stop.signal }));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

import OpenAI, { APIConnectionTimeoutError } from "openai";
import { z } from "zod";
import { llmConfig } from "@/config";
import { AppError } from "@/shared/errors";
import { AiRefusalError, InvalidOutputError, type LlmProvider, type StructuredArgs, type StructuredResult } from "./types";

/**
 * OpenAI, through the Responses API with strict structured outputs. Ready, and not in use: AI_PROVIDER has to
 * say "openai", with a key and both model names, and PROCESSING_MODE has to be "full". No other provider ever
 * falls back to it. Tested on pretend answers only (tests/openai.test.ts).
 */

/** Reasoning tokens count against max_output_tokens, so leave room for them. */
const REASONING_HEADROOM = 8000;
/** One try. The SDK tries a 429, a 5xx or a lost connection twice more, after a pause it takes from the answer. */
const TRY_MS = 60_000;

type Json = { [k: string]: unknown };
const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
/** Not every one of these is accepted in strict mode. Our own schema checks them on the answer. */
const LIMITS = ["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems", "pattern", "format", "default"];

/** Strict mode wants every field required and no others: one that may be left out becomes one that may be null. */
export function strictSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictSchema);
  if (!isObject(node)) return node;
  const out: Json = {};
  for (const [k, v] of Object.entries(node)) {
    if (LIMITS.includes(k)) continue;
    out[k] = k === "properties" && isObject(v) ? Object.fromEntries(Object.entries(v).map(([name, s]) => [name, strictSchema(s)])) : k === "enum" ? v : strictSchema(v);
  }
  if (isObject(out.properties)) {
    const required = Array.isArray(node.required) ? node.required : [];
    out.properties = Object.fromEntries(Object.entries(out.properties).map(([name, s]) => [name, required.includes(name) ? s : { anyOf: [s, { type: "null" }] }]));
    out.required = Object.keys(out.properties as Json);
    out.additionalProperties = false;
  }
  return out;
}

/** The way back: a null that only strict mode asked for is a field that was left out. */
function withoutNulls(value: unknown, schema: unknown): unknown {
  if (!isObject(schema)) return value;
  if (Array.isArray(value)) return value.map((v) => withoutNulls(v, schema.items));
  if (!isObject(value) || !isObject(schema.properties)) return value;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const of = schema.properties;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== null || required.includes(k)).map(([k, v]) => [k, withoutNulls(v, of[k])]));
}

type Answer = Pick<OpenAI.Responses.Response, "status" | "output" | "incomplete_details" | "error">;

/** Exported for tests: validated data, or a clear error that never repeats what the model wrote. */
export function parseOpenAiResponse<S extends z.ZodType>(res: Answer, schema: S): z.infer<S> {
  const parts = (res.output ?? []).flatMap((o) => (o.type === "message" ? o.content : []));
  if (parts.some((p) => p.type === "refusal")) throw new AiRefusalError("openai", "refusal");
  if (res.incomplete_details?.reason === "content_filter") throw new AiRefusalError("openai", "content_filter");
  if (res.status !== "completed") throw new InvalidOutputError(`OpenAI did not finish its answer (${res.incomplete_details?.reason ?? res.error?.code ?? res.status ?? "unknown"})`);
  const json = z.toJSONSchema(schema);
  // One message is the rule. Should there be more, the first that fits is the answer.
  for (const p of parts) {
    if (p.type !== "output_text") continue;
    let data: unknown;
    try {
      data = JSON.parse(p.text);
    } catch {
      continue;
    }
    const checked = schema.safeParse(withoutNulls(data, json));
    if (checked.success) return checked.data;
  }
  throw new InvalidOutputError("OpenAI's answer does not fit the schema");
}

export interface OpenAiSettings {
  apiKey: string;
  writerModel: string;
  fastModel: string;
}

/** `transport` stands in for the network in tests. */
export function createOpenAi(settings: () => OpenAiSettings, transport?: typeof fetch): LlmProvider {
  let client: OpenAI | null = null;
  const openai = () => {
    const { apiKey } = settings();
    if (!apiKey) throw new AppError(503, "مفتاح OpenAI مش متضاف.", "not_configured");
    // The address is fixed here: an OPENAI_BASE_URL on the server can't send messages somewhere else.
    return (client ??= new OpenAI({ apiKey, baseURL: "https://api.openai.com/v1", timeout: TRY_MS, logLevel: "off", ...(transport ? { fetch: transport } : {}) }));
  };

  async function ask<S extends z.ZodType>(model: string, args: StructuredArgs<S>, defaults: { maxTokens: number; effort: "low" | "medium" | "high" }): Promise<StructuredResult<z.infer<S>>> {
    const api = openai();
    if (!model) throw new AppError(503, "اسم موديل OpenAI مش متضاف.", "not_configured");
    const res = await api.responses
      .create(
        {
          model,
          instructions: args.system,
          input: args.prompt,
          max_output_tokens: (args.maxTokens ?? defaults.maxTokens) + REASONING_HEADROOM,
          reasoning: { effort: args.effort ?? defaults.effort },
          text: { format: { type: "json_schema", name: args.purpose, strict: true, schema: strictSchema(z.toJSONSchema(args.schema)) as Json } },
          store: false, // asks that the response object isn't stored. What OpenAI keeps for other reasons is its own policy: to be settled before this is switched on
        },
        { signal: args.signal },
      )
      .catch((err) => {
        // It has no status of its own. 408 makes it a service that may answer later (modules/events/failures.ts).
        throw err instanceof APIConnectionTimeoutError ? Object.assign(new Error("OpenAI did not answer in time"), { status: 408 }) : err;
      });
    return {
      data: parseOpenAiResponse(res, args.schema),
      model: res.model ?? model,
      usage: { input_tokens: res.usage?.input_tokens ?? 0, output_tokens: res.usage?.output_tokens ?? 0 },
    };
  }

  return {
    write: (args) => ask(settings().writerModel, args, { maxTokens: 8000, effort: "medium" }),
    fast: (args) => ask(settings().fastModel, args, { maxTokens: 2000, effort: "low" }),
  };
}

export const openaiProvider = createOpenAi(() => llmConfig().openai);

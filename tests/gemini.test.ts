import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { GenerateContentResponse } from "@google/genai";
import { parseGeminiResponse } from "../src/lib/llm/gemini";
import { AiRefusalError } from "../src/lib/llm/types";

const Schema = z.object({ reply: z.string(), confidence: z.number().min(0).max(1) });

function res(fields: Record<string, unknown>): GenerateContentResponse {
  return fields as unknown as GenerateContentResponse;
}

describe("parseGeminiResponse", () => {
  it("parses valid JSON that matches the schema", () => {
    const out = parseGeminiResponse(
      res({ text: '{"reply":"شكراً","confidence":0.9}', candidates: [{ finishReason: "STOP" }] }),
      Schema,
    );
    expect(out).toEqual({ reply: "شكراً", confidence: 0.9 });
  });

  it("raises a refusal when the prompt is blocked", () => {
    expect(() => parseGeminiResponse(res({ promptFeedback: { blockReason: "SAFETY" } }), Schema)).toThrow(
      AiRefusalError,
    );
  });

  it("raises a refusal when the answer is stopped for safety", () => {
    expect(() => parseGeminiResponse(res({ candidates: [{ finishReason: "SAFETY" }] }), Schema)).toThrow(
      AiRefusalError,
    );
  });

  it("rejects output that breaks the schema", () => {
    expect(() =>
      parseGeminiResponse(res({ text: '{"reply":"x","confidence":3}', candidates: [{ finishReason: "STOP" }] }), Schema),
    ).toThrow();
  });

  it("explains a cut-off answer", () => {
    expect(() =>
      parseGeminiResponse(res({ text: '{"reply":"x', candidates: [{ finishReason: "MAX_TOKENS" }] }), Schema),
    ).toThrow(/MAX_TOKENS/);
  });
});

describe("zod schemas convert to JSON Schema for Gemini", () => {
  it("keeps nullable fields and enums", async () => {
    const { ClassificationSchema } = await import("../src/modules/conversations/classification");
    const js = z.toJSONSchema(ClassificationSchema) as { properties: Record<string, unknown> };
    expect(Object.keys(js.properties)).toContain("faqId");
    expect(JSON.stringify(js.properties.category)).toContain("job_request");
  });
});

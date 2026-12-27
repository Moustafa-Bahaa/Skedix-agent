import { z } from "zod";
import type { BrandProfile } from "../brand";
import { writeStructured } from "../llm";
import { baseSystem } from "./prompts";

export const CaptionDraftSchema = z.object({
  hook: z.string().describe("First line that stops the scroll, max ~12 words"),
  facebook: z.string().describe("Full Facebook caption"),
  instagram: z.string().describe("Full Instagram caption, hashtags at the end"),
  hashtags: z.array(z.string()),
  closingQuestion: z.string().describe("Question at the end that invites comments"),
  notes: z.string().describe("One short line for the owner: what to check before posting"),
});

export const CaptionResultSchema = z.object({
  variants: z.array(CaptionDraftSchema).min(1).max(3),
});

export type CaptionDraft = z.infer<typeof CaptionDraftSchema>;

export interface CaptionRequest {
  topic: string;
  details?: string;
  format?: "reel" | "post" | "carousel";
  variants?: number;
}

export async function draftCaptions(brand: BrandProfile, req: CaptionRequest) {
  const n = Math.min(Math.max(req.variants ?? 2, 1), 3);
  const prompt = [
    `Write ${n} different caption options for a ${req.format ?? "reel"} about:`,
    `<topic>${req.topic}</topic>`,
    req.details ? `<details>${req.details}</details>` : "",
    `Each option needs a different angle. Facebook can be a little longer; Instagram tighter.`,
    `Hashtags: 3 to 6, relevant, no spammy ones.`,
  ]
    .filter(Boolean)
    .join("\n");

  return writeStructured({
    purpose: "caption",
    system: baseSystem(brand, "Your job right now: draft captions for the owner to approve."),
    prompt,
    schema: CaptionResultSchema,
    effort: "medium",
  });
}

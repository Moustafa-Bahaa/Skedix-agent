import { z } from "zod";
import type { PostMetrics } from "@/shared/types";
import type { BrandProfile } from "../brand";
import { writeStructured } from "../llm";
import { baseSystem } from "./prompts";

export const WeeklyReportSchema = z.object({
  headline: z.string().describe("One sentence: how the week went"),
  bestPost: z.object({ id: z.string(), why: z.string() }).nullable(),
  worstPost: z.object({ id: z.string(), why: z.string() }).nullable(),
  patterns: z.array(z.string()).max(5),
  nextWeek: z.array(z.string()).min(1).max(5).describe("Concrete suggestions for next week"),
});

export type WeeklyReport = z.infer<typeof WeeklyReportSchema>;

export interface CommentStats {
  total: number;
  byCategory: Record<string, number>;
  autoReplied: number;
  approved: number;
  pending: number;
}

export async function writeWeeklyReport(
  brand: BrandProfile,
  posts: PostMetrics[],
  commentStats: CommentStats,
) {
  const rows = posts
    .map(
      (p) =>
        `- id=${p.id} [${p.platform}] ${p.createdAt} | likes ${p.likes} | comments ${p.comments} | shares ${p.shares ?? "-"} | ${p.text.replace(/\s+/g, " ").slice(0, 160)}`,
    )
    .join("\n");

  const prompt = [
    `Write the weekly report for the owner, in Egyptian Arabic.`,
    `Only use the numbers given. If there is too little data, say so instead of guessing.`,
    `<posts_last_7_days>\n${rows || "(no posts this week)"}\n</posts_last_7_days>`,
    `<comment_stats>${JSON.stringify(commentStats)}</comment_stats>`,
  ].join("\n");

  return writeStructured({
    purpose: "report",
    system: baseSystem(brand, "Your job right now: write the weekly performance report."),
    prompt,
    schema: WeeklyReportSchema,
    effort: "medium",
  });
}

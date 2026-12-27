import { z } from "zod";
import type { PostMetrics } from "@/shared/types";
import type { BrandProfile } from "../brand";
import { writeStructured } from "../llm";
import { baseSystem } from "./prompts";

export const WeeklyPlanSchema = z.object({
  summary: z.string(),
  items: z
    .array(
      z.object({
        day: z.enum(["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"]),
        time: z.string().describe("HH:MM, Africa/Cairo"),
        platform: z.enum(["facebook", "instagram", "both"]),
        format: z.enum(["reel", "post", "carousel"]),
        topic: z.string(),
        hook: z.string(),
        why: z.string().describe("One line: why this topic/time, based on the data given"),
      }),
    )
    .min(3)
    .max(10),
});

export type WeeklyPlan = z.infer<typeof WeeklyPlanSchema>;

export async function draftWeeklyPlan(
  brand: BrandProfile,
  recentPosts: PostMetrics[],
  ideas?: string,
) {
  const data = recentPosts
    .slice(0, 40)
    .map(
      (p) =>
        `- [${p.platform}] ${p.createdAt} | reactions/likes ${p.likes} | comments ${p.comments} | shares ${p.shares ?? "-"} | ${truncate(p.text, 140)}`,
    )
    .join("\n");

  const prompt = [
    `Plan next week's content (posts per week: 4 to 6).`,
    `Base posting days and times on the performance data below when it shows a pattern; otherwise say the time is a starting guess.`,
    `<recent_posts>\n${data || "(no data yet)"}\n</recent_posts>`,
    ideas ? `<owner_ideas>${ideas}</owner_ideas>` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return writeStructured({
    purpose: "plan",
    system: baseSystem(brand, "Your job right now: propose next week's content plan."),
    prompt,
    schema: WeeklyPlanSchema,
    effort: "medium",
  });
}

function truncate(s: string, n: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

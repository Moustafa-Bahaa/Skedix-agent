import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * The brand profile is the agent's "memory" of how a page speaks.
 * Each workspace keeps its own in workspaces.brand (edited in Settings).
 * The JSON files in /config only seed a new workspace.
 */
export const FaqSchema = z.object({
  id: z.string(),
  question: z.string(),
  examples: z.array(z.string()).default([]),
  answer: z.string(),
});

export const AutoReplyRulesSchema = z.object({
  // Which comment categories may be answered without approval.
  categories: z.array(z.enum(["praise", "faq"])).default(["praise", "faq"]),
  // Minimum classifier confidence for an automatic reply.
  minConfidence: z.number().min(0).max(1).default(0.85),
  // Safety valve: never send more than this many automatic replies per hour.
  maxPerHour: z.number().int().min(0).default(20),
});

export const SkipRulesSchema = z.object({
  // Comments with no words at all ("1", "❤️", "🔥🔥") are closed without the agent.
  noWords: z.boolean().default(true),
  // Exact comment texts another tool already handles (e.g. a Business Suite automation
  // that sends a private message for "لينك"). Closed without the agent.
  keywords: z.array(z.string()).default([]),
});

export const BrandProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  audience: z.string().default(""),
  voice: z.array(z.string()).default([]),
  language: z.string().default("Egyptian Arabic"),
  sampleCaptions: z.array(z.string()).default([]),
  faqs: z.array(FaqSchema).default([]),
  bannedWords: z.array(z.string()).default([]),
  defaultHashtags: z.array(z.string()).default([]),
  emojiPolicy: z.string().default("At most one or two emojis, only when natural."),
  skip: SkipRulesSchema.default({ noWords: true, keywords: [] }),
  autoReply: AutoReplyRulesSchema.default({
    categories: ["praise", "faq"],
    minConfidence: 0.85,
    maxPerHour: 20,
  }),
});

export type BrandProfile = z.infer<typeof BrandProfileSchema>;
export type Faq = z.infer<typeof FaqSchema>;

const cache = new Map<string, BrandProfile>();

export function loadBrand(brandId: string): BrandProfile {
  const hit = cache.get(brandId);
  if (hit) return hit;
  if (!/^[a-z0-9-]+$/.test(brandId)) throw new Error(`Invalid brand id: ${brandId}`);
  const file = path.join(process.cwd(), "config", `brand.${brandId}.json`);
  const profile = BrandProfileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  cache.set(brandId, profile);
  return profile;
}

/** The brand profile of a workspace, with defaults for anything not filled in yet. */
export function brandOf(ws: { slug: string; name: string; brand: Record<string, unknown> }): BrandProfile {
  return BrandProfileSchema.parse({ ...ws.brand, id: ws.slug, name: (ws.brand.name as string) || ws.name });
}

/** Starting profile for a new workspace: the matching /config file if there is one. */
export function seedBrand(slug: string, name: string): BrandProfile {
  try {
    return { ...loadBrand(slug), id: slug, name };
  } catch {
    return BrandProfileSchema.parse({ id: slug, name });
  }
}

/** Renders the brand profile as stable text for the system prompt (cache-friendly). */
export function brandToPrompt(brand: BrandProfile): string {
  const lines: string[] = [
    `<brand name="${brand.name}">`,
    `Description: ${brand.description}`,
    `Audience: ${brand.audience}`,
    `Language: ${brand.language}`,
    `Voice:`,
    ...brand.voice.map((v) => `- ${v}`),
    `Emoji policy: ${brand.emojiPolicy}`,
  ];
  if (brand.bannedWords.length) {
    lines.push(`Never use these words or phrases: ${brand.bannedWords.join(" | ")}`);
  }
  if (brand.defaultHashtags.length) {
    lines.push(`Usual hashtags: ${brand.defaultHashtags.join(" ")}`);
  }
  if (brand.sampleCaptions.length) {
    lines.push(`<sample_captions>`);
    brand.sampleCaptions.forEach((c, i) => lines.push(`<caption n="${i + 1}">${c}</caption>`));
    lines.push(`</sample_captions>`);
  }
  if (brand.faqs.length) {
    lines.push(`<faqs>`);
    for (const f of brand.faqs) {
      lines.push(
        `<faq id="${f.id}"><question>${f.question}</question>` +
          (f.examples.length ? `<also_asked_as>${f.examples.join(" | ")}</also_asked_as>` : "") +
          `<answer>${f.answer}</answer></faq>`,
      );
    }
    lines.push(`</faqs>`);
  }
  lines.push(`</brand>`);
  return lines.join("\n");
}

const norm = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[\s.!؟?،,]+/g, " ").trim();

/**
 * Why a comment needs no answer from the agent, or null when it does.
 * Saves AI calls on giveaway entries ("1", "2") and on comments a separate automation answers.
 */
export function skipReason(text: string, rules: z.infer<typeof SkipRulesSchema>): string | null {
  if (rules.noWords && !/\p{L}/u.test(text)) return "no words to answer";
  const t = norm(text);
  if (t && rules.keywords.some((k) => norm(k) === t)) return "handled by another automation";
  return null;
}

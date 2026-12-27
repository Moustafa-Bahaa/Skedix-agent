import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { stretchFree } from "./words";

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
  // Keywords a Meta Business Suite automation answers ("comment contains"). A comment with
  // one of them waits `waitMinutes` for that automation's reply; if none appears, Skedix
  // handles it (quick reply or the agent).
  keywords: z.array(z.string()).default([]),
  waitMinutes: z.number().int().min(1).max(120).default(10),
});

export const SpamRulesSchema = z.object({
  // Comments containing one of these words or phrases are closed as spam (no AI call).
  words: z.array(z.string()).default([]),
  // Comments with a link or a phone number are closed as spam.
  links: z.boolean().default(false),
  // Links that are fine (your own site): "idroid.run" keeps "https://idroid.run/x" out of spam.
  allowedLinks: z.array(z.string()).default([]),
  // Let the AI close comments it is sure are spam. Off: anything it suspects waits for you, tagged.
  useAi: z.boolean().default(false),
});
export type SpamRules = z.infer<typeof SpamRulesSchema>;

const LINK = /(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(?:com|net|org|io|me|link|ly|site|shop|store|app|run|xyz)\b\S*|t\.me\/\S+|wa\.me\/\S+)/gi;
const PHONE = /\+?\d[\d\s-]{9,}\d/;

/** Why the owner's rules call a comment spam, or null. */
export function spamReason(text: string, rules: SpamRules): string | null {
  if (rules.words.length && matchesAutomation(text, rules.words)) return "spam word";
  if (rules.links) {
    const links = (text.match(LINK) ?? []).filter(
      (l) => !rules.allowedLinks.some((a) => a.trim() && l.toLowerCase().includes(a.trim().toLowerCase())),
    );
    if (links.length || PHONE.test(text)) return "spam link";
  }
  return null;
}

export const QuickReplySchema = z.object({
  id: z.string(),
  enabled: z.boolean().default(true),
  // Comments that are exactly one of these (after dropping spaces, punctuation and emoji,
  // with Arabic digits read as Latin: "١ " matches "1").
  triggers: z.array(z.string()).default([]),
  // Also any comment with no words at all (only numbers, emoji, punctuation).
  noWords: z.boolean().default(false),
  // One is picked at random each time; {name} becomes the person's name.
  replies: z.array(z.string()).default([]),
});
export type QuickReply = z.infer<typeof QuickReplySchema>;

/** Plain thanks: they state nothing about the business. */
const DEFAULT_PRAISE_REPLIES = ["شكرًا جدًا على كلامك ❤️", "ده من ذوقك والله ❤️", "ربنا يكرمك 🙏", "كلامك فرّحنا، شكرًا ❤️"];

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
  // What an automatic reply to praise may say. One is picked at random; {name} becomes the
  // person's name. Empty: praise waits for approval.
  praiseReplies: z.array(z.string()).default(DEFAULT_PRAISE_REPLIES),
  defaultHashtags: z.array(z.string()).default([]),
  emojiPolicy: z.string().default("At most one or two emojis, only when natural."),
  skip: SkipRulesSchema.default({ noWords: true, keywords: [], waitMinutes: 10 }),
  quickReplies: z.array(QuickReplySchema).default([]),
  spam: SpamRulesSchema.default({ words: [], links: false, allowedLinks: [], useAi: false }),
  // Safety valve for quick replies, separate from the AI auto replies.
  quickReplyMaxPerHour: z.number().int().min(0).max(500).default(60),
  autoReply: AutoReplyRulesSchema.default({
    categories: ["praise", "faq"],
    minConfidence: 0.85,
    maxPerHour: 20,
  }),
});

export type BrandProfile = z.infer<typeof BrandProfileSchema>;
export type Faq = z.infer<typeof FaqSchema>;

/** The owner's answer to a faq, or null while it was never filled in. */
export function approvedAnswer(f: Pick<Faq, "answer">): string | null {
  const answer = f.answer.trim();
  return answer && !/placeholder/i.test(answer) ? answer : null;
}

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
      const answer = approvedAnswer(f);
      lines.push(
        `<faq id="${f.id}"><question>${f.question}</question>` +
          (f.examples.length ? `<also_asked_as>${f.examples.join(" | ")}</also_asked_as>` : "") +
          (answer ? `<answer>${answer}</answer></faq>` : `<no_approved_answer/></faq>`),
      );
    }
    lines.push(`</faqs>`);
  }
  lines.push(`</brand>`);
  return lines.join("\n");
}

/** Comment text reduced to letters and digits, Arabic digits as Latin: "١ 🔥" → "1". */
export function matchKey(text: string): string {
  return stretchFree(text)
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Comments this short count as a quick-reply match when one of their words is a trigger. */
export const QUICK_REPLY_MAX_WORDS = 4;

/**
 * The first enabled quick reply that fits a comment, or null. A comment fits when it is
 * a trigger ("١ " = "1"), or is short (up to 4 words) and has a trigger as a whole word
 * ("1 نجرب", "٢ 2", "عايز لينك").
 */
export function matchQuickReply(text: string, rules: QuickReply[]): QuickReply | null {
  const key = matchKey(text);
  const w = words(text);
  const noWords = !/\p{L}/u.test(text);
  for (const r of rules) {
    if (!r.enabled || !r.replies.some((x) => x.trim())) continue;
    const triggers = r.triggers.map(matchKey).filter(Boolean);
    if (key && triggers.includes(key)) return r;
    if (w.length > 0 && w.length <= QUICK_REPLY_MAX_WORDS && w.some((x) => triggers.includes(x))) return r;
    if (r.noWords && noWords) return r;
  }
  return null;
}

/** Words of a comment as matchKey reads them: "@bb_code_ ابعت اللينك!" → ["bb","code","ابعت","اللينك"]. */
const words = (text: string) =>
  stretchFree(text)
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Whether a comment contains one of the Business Suite automation's keywords, the way
 * "comment contains" reads them: a whole word, or a whole phrase for multi-word keywords.
 */
export function matchesAutomation(text: string, keywords: string[]): boolean {
  const w = words(text);
  if (!w.length) return false;
  const joined = ` ${w.join(" ")} `;
  return keywords.some((k) => {
    const kw = words(k);
    if (!kw.length) return false;
    return kw.length === 1 ? w.includes(kw[0]) : joined.includes(` ${kw.join(" ")} `);
  });
}

/** A comment with no words at all ("1", "❤️", "🔥🔥"), closed when the rule is on. */
export function isWordless(text: string, rules: z.infer<typeof SkipRulesSchema>): boolean {
  return rules.noWords && !/\p{L}/u.test(text);
}

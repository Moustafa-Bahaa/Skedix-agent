import { z } from "zod";

/**
 * All configuration comes from environment variables (see .env.example).
 * Values are validated lazily so that `next build` works without secrets.
 */
const EnvSchema = z.object({
  // AI provider: "gemini" (free tier, for testing) or "claude"
  AI_PROVIDER: z.enum(["gemini", "claude"]).default("gemini"),

  // Google Gemini API (key from Google AI Studio)
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_WRITER_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_FAST_MODEL: z.string().default("gemini-3.5-flash-lite"),

  // Claude API
  ANTHROPIC_API_KEY: z.string().default(""),
  CLAUDE_WRITER_MODEL: z.string().default("claude-sonnet-5-5"),
  CLAUDE_FAST_MODEL: z.string().default("claude-haiku-5-5"),

  // Meta (Facebook Page + Instagram professional account)
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),
  META_GRAPH_VERSION: z.string().default("v24.0"),
  FB_PAGE_ID: z.string().min(1),
  FB_PAGE_ACCESS_TOKEN: z.string().min(1),
  IG_USER_ID: z.string().min(1),
  IG_USERNAME: z.string().default(""),

  // Supabase
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Vercel sends this as "Authorization: Bearer <CRON_SECRET>" to the daily cron route.
  CRON_SECRET: z.string().default(""),

  // Dashboard login
  DASHBOARD_USER: z.string().min(1).default("admin"),
  DASHBOARD_PASSWORD: z.string().min(8),

  // Agent behaviour
  BRAND_ID: z.string().default("bbcode"),
  AUTO_REPLY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  REPORT_CRON: z.string().default("0 10 * * 6"), // Saturday 10:00
  REPORT_TIMEZONE: z.string().default("Africa/Cairo"),
}).superRefine((e, ctx) => {
  // Only the key of the provider in use is required.
  if (e.AI_PROVIDER === "gemini" && !e.GEMINI_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["GEMINI_API_KEY"], message: "required when AI_PROVIDER=gemini" });
  }
  if (e.AI_PROVIDER === "claude" && !e.ANTHROPIC_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["ANTHROPIC_API_KEY"], message: "required when AI_PROVIDER=claude" });
  }
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid or missing environment variables: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}

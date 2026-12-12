import { z } from "zod";

/**
 * All configuration comes from environment variables (see .env.example).
 * Values are validated lazily so that `next build` works without secrets.
 * Page tokens and brand settings no longer live here: each workspace keeps
 * its own in the database.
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

  // Meta app (Skedix on developers.facebook.com)
  META_APP_ID: z.string().default(""),
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),
  META_GRAPH_VERSION: z.string().default("v24.0"),
  // Optional: a "Facebook Login for Business" configuration id. Without it the
  // login dialog asks for the scopes in META_LOGIN_SCOPES.
  META_LOGIN_CONFIG_ID: z.string().default(""),
  // pages_messaging (Facebook private messages) is left out until the app has the
  // Messenger use case; Meta refuses the whole login dialog for a scope the app lacks.
  // Add it here, or in META_LOGIN_SCOPES, once it is there.
  META_LOGIN_SCOPES: z
    .string()
    .default(
      "pages_show_list,pages_read_engagement,pages_manage_engagement,pages_manage_metadata,pages_read_user_content,instagram_basic,instagram_manage_comments,instagram_manage_messages,business_management",
    ),

  // Supabase
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Encrypts page tokens stored in the database. Any long random text (32+ characters).
  TOKEN_ENCRYPTION_KEY: z.string().min(32),

  // Telegram alerts (optional). Bot from @BotFather.
  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_BOT_USERNAME: z.string().default(""),
  TELEGRAM_WEBHOOK_SECRET: z.string().default(""),

  // Vercel sends this as "Authorization: Bearer <CRON_SECRET>" to the daily cron route.
  CRON_SECRET: z.string().default(""),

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

/** Public values the browser and the auth proxy need. Never secrets. */
export function publicSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  return { url, key, ready: Boolean(url && key) };
}

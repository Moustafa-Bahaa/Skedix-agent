import { z } from "zod";

/**
 * All configuration comes from environment variables (see .env.example).
 * Values are validated lazily so that `next build` works without secrets.
 * Page tokens and brand settings no longer live here: each workspace keeps
 * its own in the database.
 *
 * Each part of the app reads only its own section below; the full list stays private here.
 */
const EnvSchema = z.object({
  // Only the exact word "full" lets the AI and automatic replies work. Missing, empty or anything else: "observe".
  PROCESSING_MODE: z.string().default("").transform((v) => (v === "full" ? ("full" as const) : ("observe" as const))),

  // AI provider: "gemini" (free tier, for testing), "claude" or "openai"
  AI_PROVIDER: z.enum(["gemini", "claude", "openai"]).default("gemini"),

  // Google Gemini API (key from Google AI Studio)
  GEMINI_API_KEY: z.string().default(""),
  GEMINI_WRITER_MODEL: z.string().default("gemini-3.8-flash"),
  GEMINI_FAST_MODEL: z.string().default("gemini-3.5-flash-lite"),

  // Claude API
  ANTHROPIC_API_KEY: z.string().default(""),
  CLAUDE_WRITER_MODEL: z.string().default("claude-sonnet-5-5"),
  CLAUDE_FAST_MODEL: z.string().default("claude-haiku-5-5"),

  // OpenAI API. The models have no default: which ones is decided when it is switched on, after an evaluation.
  OPENAI_API_KEY: z.string().default(""),
  OPENAI_WRITER_MODEL: z.string().default(""),
  OPENAI_FAST_MODEL: z.string().default(""),

  // The agent playground: made-up messages and a stand-in for the model. "on" and nothing else opens it.
  AGENT_PLAYGROUND: z.string().default("").transform((v) => v.trim().toLowerCase() === "on"),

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

  // New customers. Closed unless this says "true". People who are in a workspace already are not touched.
  SIGNUPS_OPEN: z.string().default("").transform((v) => v.trim().toLowerCase() === "true"),
  // While closed: the emails that may start a workspace anyway, with commas between them.
  SIGNUPS_ALLOWED: z.string().default("").transform((v) => v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)),

  // Private messages with versions, and the deletion of messages people unsend. Both need the SQL in
  // supabase/proposals first. "on" and nothing else switches them on (docs/MESSAGE_LIFECYCLE_PROPOSAL.md).
  MESSAGE_LIFECYCLE: z.string().default("").transform((v) => v.trim().toLowerCase() === "on"),
  // Acting on Meta's deletion notices. Stays off until a real one has been seen. Does nothing without the one above.
  MESSAGE_DELETION_INTAKE: z.string().default("").transform((v) => v.trim().toLowerCase() === "on"),
  // Also erase the copy a workspace kept after the page left it. The owner of Skedix decides.
  MESSAGE_DELETION_PRIOR: z.string().default("").transform((v) => v.trim().toLowerCase() === "on"),

  // Reading back private messages that no webhook brought. "compare" only counts, "store" keeps them; anything else is off.
  // Needs MESSAGE_LIFECYCLE, its SQL, and a page that was switched on in the database (docs/MESSAGE_RECOVERY.md).
  MESSAGE_RECOVERY: z.string().default("").transform((v) => { const m = v.trim().toLowerCase(); return m === "compare" || m === "store" ? m : "off"; }),

  REPORT_CRON: z.string().default("0 10 * * 6"), // Saturday 10:00
  REPORT_TIMEZONE: z.string().default("Africa/Cairo"),
}).superRefine((e, ctx) => {
  if (e.PROCESSING_MODE !== "full") return; // no provider is asked, so none needs a key
  // Only the key of the provider in use is required.
  if (e.AI_PROVIDER === "gemini" && !e.GEMINI_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["GEMINI_API_KEY"], message: "required when AI_PROVIDER=gemini" });
  }
  if (e.AI_PROVIDER === "claude" && !e.ANTHROPIC_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["ANTHROPIC_API_KEY"], message: "required when AI_PROVIDER=claude" });
  }
  if (e.AI_PROVIDER === "openai") for (const key of ["OPENAI_API_KEY", "OPENAI_WRITER_MODEL", "OPENAI_FAST_MODEL"] as const) if (!e[key]) ctx.addIssue({ code: "custom", path: [key], message: "required when AI_PROVIDER=openai" });
});

type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid or missing environment variables: ${missing}`);
  }
  cached = parsed.data;
  return cached;
}

export function databaseConfig() {
  const e = env();
  return { url: e.SUPABASE_URL, serviceRoleKey: e.SUPABASE_SERVICE_ROLE_KEY };
}

/** See lib/processing-mode.ts. */
export const processingMode = () => env().PROCESSING_MODE;

export function llmConfig() {
  const e = env();
  return {
    provider: e.AI_PROVIDER,
    gemini: { apiKey: e.GEMINI_API_KEY, writerModel: e.GEMINI_WRITER_MODEL, fastModel: e.GEMINI_FAST_MODEL },
    claude: { apiKey: e.ANTHROPIC_API_KEY, writerModel: e.CLAUDE_WRITER_MODEL, fastModel: e.CLAUDE_FAST_MODEL },
    openai: { apiKey: e.OPENAI_API_KEY, writerModel: e.OPENAI_WRITER_MODEL, fastModel: e.OPENAI_FAST_MODEL },
  };
}

/** Whether the playground is there at all, for its page and for its route (modules/simulation). */
export const playgroundOpen = () => env().AGENT_PLAYGROUND;

export function metaConfig() {
  const e = env();
  return {
    appId: e.META_APP_ID,
    appSecret: e.META_APP_SECRET,
    webhookVerifyToken: e.META_WEBHOOK_VERIFY_TOKEN,
    graphVersion: e.META_GRAPH_VERSION,
    loginConfigId: e.META_LOGIN_CONFIG_ID,
    loginScopes: e.META_LOGIN_SCOPES,
  };
}

export function telegramConfig() {
  const e = env();
  return { botToken: e.TELEGRAM_BOT_TOKEN, botUsername: e.TELEGRAM_BOT_USERNAME, webhookSecret: e.TELEGRAM_WEBHOOK_SECRET };
}

export function messageLifecycleConfig() {
  const e = env();
  return { on: e.MESSAGE_LIFECYCLE, deletionIntake: e.MESSAGE_LIFECYCLE && e.MESSAGE_DELETION_INTAKE, priorWorkspaces: e.MESSAGE_DELETION_PRIOR };
}

/** "off" whenever private messages have no versions: recovery counts on them. */
export function messageRecoveryMode(): "off" | "compare" | "store" {
  const e = env();
  return e.MESSAGE_LIFECYCLE ? e.MESSAGE_RECOVERY : "off";
}

export function signupConfig() {
  const e = env();
  return { open: e.SIGNUPS_OPEN, allowed: e.SIGNUPS_ALLOWED };
}

export function scheduleConfig() {
  const e = env();
  return { cronSecret: e.CRON_SECRET, reportCron: e.REPORT_CRON, reportTimezone: e.REPORT_TIMEZONE };
}

/** Encrypts and decrypts the page tokens in the database (see lib/crypto.ts). */
export const tokenEncryptionKey = () => env().TOKEN_ENCRYPTION_KEY;

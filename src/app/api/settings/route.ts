import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, requireApi } from "@/lib/auth";
import { brandOf, FaqSchema, QuickReplySchema } from "@/lib/brand";
import { logAction, updateWorkspace } from "@/lib/db";
import { log } from "@/shared/log";

export const runtime = "nodejs";

const lines = z.array(z.string().trim().max(400)).max(30);

const Body = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  autoReplyEnabled: z.boolean().optional(),
  brand: z
    .object({
      description: z.string().max(1500),
      audience: z.string().max(800),
      language: z.string().max(200),
      voice: lines,
      sampleCaptions: z.array(z.string().max(2200)).max(10),
      bannedWords: lines,
      praiseReplies: lines,
      defaultHashtags: lines,
      emojiPolicy: z.string().max(300),
      faqs: z.array(FaqSchema).max(50),
      quickReplies: z.array(QuickReplySchema).max(20),
      spam: z.object({
        words: z.array(z.string().trim().max(100)).max(200),
        links: z.boolean(),
        allowedLinks: z.array(z.string().trim().max(200)).max(50),
        useAi: z.boolean(),
      }),
      quickReplyMaxPerHour: z.number().int().min(0).max(500),
      skip: z.object({ noWords: z.boolean(), keywords: z.array(z.string().trim().max(100)).max(100), waitMinutes: z.number().int().min(1).max(120).optional() }),
    })
    .partial()
    .optional(),
});

/** Saves the workspace's brand voice, FAQs and auto-reply switch. Owners and admins only. */
export async function POST(req: NextRequest) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad request", code: "invalid_request" }, { status: 400 });
    const b = parsed.data;
    const clean = (xs?: string[]) => xs?.map((x) => x.trim()).filter(Boolean);
    const brand = b.brand
      ? {
          ...ws.brand,
          ...b.brand,
          voice: clean(b.brand.voice) ?? ws.brand.voice,
          bannedWords: clean(b.brand.bannedWords) ?? ws.brand.bannedWords,
          praiseReplies: clean(b.brand.praiseReplies) ?? ws.brand.praiseReplies,
          defaultHashtags: clean(b.brand.defaultHashtags) ?? ws.brand.defaultHashtags,
          ...(b.brand.spam
            ? {
                spam: {
                  ...b.brand.spam,
                  words: clean(b.brand.spam.words) ?? [],
                  allowedLinks: clean(b.brand.spam.allowedLinks) ?? [],
                },
              }
            : {}),
          ...(b.brand.quickReplies
            ? {
                quickReplies: b.brand.quickReplies.map((r) => ({
                  ...r,
                  triggers: clean(r.triggers) ?? [],
                  replies: clean(r.replies) ?? [],
                })),
              }
            : {}),
          ...(b.brand.skip ? {
                skip: {
                  noWords: b.brand.skip.noWords,
                  keywords: clean(b.brand.skip.keywords) ?? [],
                  waitMinutes: b.brand.skip.waitMinutes ?? brandOf(ws).skip.waitMinutes,
                },
              } : {}),
        }
      : undefined;
    if (brand) brandOf({ ...ws, brand }); // throws if the result is not a valid profile
    await updateWorkspace(ws.id, {
      ...(b.name ? { name: b.name } : {}),
      ...(b.autoReplyEnabled !== undefined ? { auto_reply_enabled: b.autoReplyEnabled } : {}),
      ...(brand ? { brand } : {}),
    });
    // Who changed what, by name only. Turning automatic replies on or off is said in full.
    const changed = [...(b.name && b.name !== ws.name ? ["name"] : []), ...Object.keys(b.brand ?? {}).filter((k) => JSON.stringify((brand as Record<string, unknown>)[k]) !== JSON.stringify((ws.brand as Record<string, unknown>)[k]))];
    const auto = b.autoReplyEnabled !== undefined && b.autoReplyEnabled !== ws.auto_reply_enabled ? { autoReply: b.autoReplyEnabled } : {};
    if (changed.length || "autoReply" in auto) await logAction(ws, "settings_changed", ws.id, { actor: user.id, changed, ...auto }).catch((e) => log.error("[audit]", e));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}

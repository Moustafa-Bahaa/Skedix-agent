import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { logAction, updateWorkspace } from "@/lib/db";
import { AUTONOMY, autonomyOf, AVAILABLE_AUTONOMY, OPTIONAL_RULES, policyOf, PolicySettings } from "@/modules/policy/settings";
import { AppError } from "@/shared/errors";

export const runtime = "nodejs";

export async function GET() {
  try {
    const { ws } = await requireApi();
    return NextResponse.json({ autonomy: autonomyOf(ws), available: AVAILABLE_AUTONOMY, optionalRules: OPTIONAL_RULES, settings: policyOf(ws) });
  } catch (err) {
    return apiError(err);
  }
}

const Body = z.strictObject({ autonomy: z.enum(AUTONOMY), settings: PolicySettings });

/** Replaces the workspace's policy. The autonomy level is the automatic reply switch in Settings. */
export async function PUT(req: NextRequest) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { autonomy, settings } = await readBody(req, Body);
    if (autonomy === "autonomous") throw new AppError(422, "الوضع الذاتي الكامل لسه مش متاح", "autonomy_unavailable");
    await updateWorkspace(ws.id, { policy: settings, auto_reply_enabled: autonomy === "semi_autonomous" });
    await logAction(ws, "policy_changed", ws.id, { actor: user.id, autonomy, settings });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}

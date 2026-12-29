import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { playgroundOpen } from "@/config";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { listKnowledge } from "@/modules/knowledge/manage";
import { inspectQuestion } from "@/modules/knowledge/retrieve";
import { factsFrom } from "@/modules/simulation/input";

export const runtime = "nodejs";

/** `before`: what the same made-up person said earlier, the latest last. The workspace is the caller's own: there is no field for another. */
const Body = z.strictObject({ question: z.string().trim().min(1).max(500), before: z.array(z.string().trim().min(1).max(500)).max(3).default([]) });

/** The Knowledge Tester: what the assistant would find for a question. It reads, and does nothing else: no model, no draft, no record of the question. */
export async function POST(req: NextRequest) {
  try {
    const { ws } = await requireApi({ admin: true });
    const { question, before } = await readBody(req, Body);
    const result = await inspectQuestion(ws.id, brandOf(ws), { text: question, about: before.join("\n") || null });
    // Only where the playground is open can what was found be tried there.
    const trial = playgroundOpen() ? factsFrom(result.facts, await listKnowledge(ws)) : null;
    return NextResponse.json({ result, trial });
  } catch (err) {
    return apiError(err);
  }
}

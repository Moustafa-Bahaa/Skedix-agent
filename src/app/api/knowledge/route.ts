import { NextResponse, type NextRequest } from "next/server";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { KnowledgeInput } from "@/modules/knowledge/item";
import { addKnowledge, listKnowledge } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

/** The workspace's facts and rules, with whether each is in use now. */
export async function GET() {
  try {
    const { ws } = await requireApi();
    return NextResponse.json({ items: await listKnowledge(ws) });
  } catch (err) {
    return apiError(err);
  }
}

/** Adds one. Owners and admins only, like every change below /api/knowledge. */
export async function POST(req: NextRequest) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    return NextResponse.json(await addKnowledge(ws, await readBody(req, KnowledgeInput), user.id));
  } catch (err) {
    return apiError(err);
  }
}

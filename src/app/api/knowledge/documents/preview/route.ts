import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { previewDocument } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

const Body = z.strictObject({ id: z.uuid().nullable(), title: z.string().trim().min(1).max(200), content: z.string().trim().min(1).max(50_000) });

/** Shows what a document would become. Nothing is saved. */
export async function POST(req: NextRequest) {
  try {
    const { ws } = await requireApi({ admin: true });
    const { id, ...input } = await readBody(req, Body);
    return NextResponse.json(await previewDocument(ws, input, id));
  } catch (err) {
    return apiError(err);
  }
}

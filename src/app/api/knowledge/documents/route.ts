import { NextResponse, type NextRequest } from "next/server";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { DocumentInput } from "@/modules/knowledge/item";
import { listDocuments, saveDocument } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

export async function GET() {
  try {
    const { ws } = await requireApi();
    return NextResponse.json({ documents: await listDocuments(ws) });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    return NextResponse.json(await saveDocument(ws, await readBody(req, DocumentInput), user.id));
  } catch (err) {
    return apiError(err);
  }
}

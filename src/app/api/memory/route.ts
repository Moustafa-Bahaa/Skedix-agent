import { NextResponse, type NextRequest } from "next/server";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { addNote, listNotes, NoteInput } from "@/modules/memory/notes";

export const runtime = "nodejs";

/** The workspace's long-term notes that are in use now. */
export async function GET() {
  try {
    const { ws } = await requireApi();
    return NextResponse.json({ notes: await listNotes(ws) });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    return NextResponse.json(await addNote(ws, await readBody(req, NoteInput), user.id));
  } catch (err) {
    return apiError(err);
  }
}

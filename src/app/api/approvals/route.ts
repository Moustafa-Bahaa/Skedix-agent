import { NextResponse, type NextRequest } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { listApprovals } from "@/modules/approvals/decisions";
import { AppError } from "@/shared/errors";
import { APPROVAL_STATUSES, type ApprovalStatus } from "@/shared/types";

export const runtime = "nodejs";

/** Requests of the workspace, newest first. ?status=pending for the open ones. */
export async function GET(req: NextRequest) {
  try {
    const { ws } = await requireApi();
    const status = req.nextUrl.searchParams.get("status");
    if (status && !APPROVAL_STATUSES.includes(status as ApprovalStatus)) throw new AppError(400, "status: unknown");
    return NextResponse.json({ approvals: await listApprovals(ws, status as ApprovalStatus | null) });
  } catch (err) {
    return apiError(err);
  }
}

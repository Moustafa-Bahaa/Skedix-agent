import { NextResponse, type NextRequest } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { jobsOf } from "@/modules/jobs/manage";
import { AppError } from "@/shared/errors";
import { JOB_STATUSES, type JobStatus } from "@/shared/types";

export const runtime = "nodejs";

/** The workspace's jobs, newest first. ?status=failed for the ones that gave up. */
export async function GET(req: NextRequest) {
  try {
    const { ws } = await requireApi();
    const status = req.nextUrl.searchParams.get("status");
    if (status && !JOB_STATUSES.includes(status as JobStatus)) throw new AppError(400, "status: unknown");
    return NextResponse.json({ jobs: await jobsOf(ws, status as JobStatus | null) });
  } catch (err) {
    return apiError(err);
  }
}

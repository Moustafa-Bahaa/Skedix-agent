import { NextResponse, type NextRequest } from "next/server";
import { playgroundOpen } from "@/config";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { mockProvider } from "@/lib/llm/mock";
import { traced } from "@/lib/route";
import { SimulationInput } from "@/modules/simulation/input";
import { simulate } from "@/modules/simulation/run";
import { NotFoundError } from "@/shared/errors";

export const runtime = "nodejs";
export const maxDuration = 15;

/**
 * Tries a made-up message on the agent (modules/simulation). The workspace is only asked who is calling:
 * nothing of it is read into the run, and nothing is written. Closed unless AGENT_PLAYGROUND says "on".
 */
export const POST = traced("playground", async (req: NextRequest) => {
  try {
    await requireApi({ admin: true });
    if (!playgroundOpen()) throw new NotFoundError();
    const input = await readBody(req, SimulationInput);
    return NextResponse.json(await simulate(input, mockProvider(input.behaviour)));
  } catch (err) {
    return apiError(err);
  }
});

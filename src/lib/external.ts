import { log } from "@/shared/log";

/**
 * One request to a service outside, with a time limit and a line in the log: which service,
 * which kind of call, how it answered and how long it took. The address is never logged,
 * because it may hold a token, and ids become ":id".
 */
export async function callOut(service: string, path: string, url: string | URL, init: RequestInit & { timeoutMs: number }): Promise<Response> {
  const { timeoutMs, ...rest } = init;
  const call = `${rest.method ?? "GET"} ${path.split("/").filter(Boolean).map((p) => (/^[a-z][a-z_]*$/i.test(p) && p !== p.toUpperCase() ? p : ":id")).join("/") || "many"}`;
  const started = Date.now();
  const note = (level: "info" | "warn", how: Record<string, string | number>) => log[level]("[external] call", { service, call, ms: Date.now() - started, ...how });
  try {
    const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
    note(res.ok ? "info" : "warn", { status: res.status });
    return res;
  } catch (err) {
    note("warn", { failed: (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name });
    throw err;
  }
}

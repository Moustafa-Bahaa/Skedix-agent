import { currentTrace, inTrace, log } from "@/shared/log";

/**
 * Gives a route's work one trace: every log line under it, and the records it leaves, carry
 * the same id. The caller gets it back in "x-trace-id", to find what happened to a request.
 */
export const traced =
  <A extends unknown[]>(source: string, handler: (...args: A) => Promise<Response>) =>
  (...args: A): Promise<Response> =>
    inTrace({ source }, async () => {
      const started = Date.now();
      const res = await handler(...args);
      res.headers.set("x-trace-id", currentTrace()!.id);
      log.info("[request] answered", { status: res.status, ms: Date.now() - started });
      return res;
    });

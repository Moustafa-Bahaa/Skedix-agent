/**
 * Next.js runs register() once when the server starts.
 * With RUN_WORKER_IN_WEB=true the background worker runs inside the website process,
 * so the whole app fits in one free web service (Render's free plan has no worker).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.RUN_WORKER_IN_WEB !== "true") return;
  const { startWorkers } = await import("./worker/start");
  // Not awaited: Next waits for register() before serving, and a slow Redis must not
  // delay the webhook's answer after a cold start. The website stays up even if Redis
  // or a key is missing; the logs say why.
  startWorkers()
    .then((stop) => process.once("SIGTERM", () => void stop()))
    .catch((err) => console.error("[worker] could not start inside the web process:", (err as Error).message));
}

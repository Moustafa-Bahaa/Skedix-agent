/**
 * Our API said no, or never answered. `code` never changes (shared/errors.ts), so the screens word it
 * themselves in the person's language (errorText); `message` is the server's own sentence.
 */
export class RequestError extends Error {
  constructor(
    message: string,
    /** 0: no answer at all. */
    readonly status: number,
    readonly code: string | null = null,
    readonly params: Record<string, string | number> | null = null,
  ) {
    super(message);
  }
}

/** One call to our own API, from the browser. Returns what it answers, or throws a RequestError. */
export async function request<T = unknown>(url: string, body?: unknown, method: "GET" | "POST" | "PUT" | "DELETE" = "POST"): Promise<T> {
  const sends = body !== undefined && body !== null && method !== "GET";
  let res: Response;
  try {
    res = await fetch(url, { method, ...(sends ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  } catch {
    throw new RequestError("", 0, "network");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string; params?: Record<string, string | number> };
  if (!res.ok) throw new RequestError(json.error ?? "", res.status, json.code ?? (json.error ? null : "internal"), json.params ?? null);
  return json as T;
}

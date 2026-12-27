/** Our API said no, or never answered. `message` is written for the person; `code` never changes. */
export class RequestError extends Error {
  constructor(
    message: string,
    /** 0: no answer at all. */
    readonly status: number,
    readonly code: string | null = null,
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
    throw new RequestError("مفيش اتصال بالإنترنت، أو الموقع مش بيرد. جرّب تاني.", 0, "network");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new RequestError(json.error ?? "حصلت مشكلة، جرّب تاني", res.status, json.code ?? null);
  return json as T;
}

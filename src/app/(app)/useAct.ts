"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Sends a change to our API and reloads the page's data. One at a time; `busy` says which. */
export function useAct() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  /** The answer, or null when it failed (then `err` says why). */
  async function act<T = unknown>(label: string, url: string, body: unknown, method: "POST" | "PUT" | "DELETE" = "POST"): Promise<T | null> {
    setBusy(label);
    setErr(null);
    try {
      const res = await fetch(url, { method, ...(method === "DELETE" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? "حصلت مشكلة، جرّب تاني");
      return json as T;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
      router.refresh();
    }
  }
  return { act, busy, err, setErr };
}

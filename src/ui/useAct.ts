"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useLocale } from "@/i18n/client";
import { errorText } from "@/i18n/text/errors";
import { request, RequestError } from "./request";
import { useToast } from "./Toast";

export interface ActOptions {
  method?: "POST" | "PUT" | "DELETE";
  /** Said when it worked. */
  done?: string;
  /** A failure is said in passing, for an action with no place of its own on the screen. */
  toastError?: boolean;
  /** Nothing on the page changed: don't read it again. */
  still?: boolean;
  /** Other words for a failure than the usual ones, or null to keep those. */
  explain?: (e: RequestError) => string | null;
}

/**
 * Every change a screen makes goes through here: one at a time (a second press while the first is
 * on its way does nothing), `busy` says which, `err` why it failed, and the page's data is read again.
 */
export function useAct() {
  const router = useRouter();
  const say = useToast();
  const locale = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const working = useRef(false);

  /** The answer, or null when it failed or something else was under way. */
  const act = useCallback(
    async <T = unknown>(label: string, url: string, body: unknown, o: ActOptions = {}): Promise<T | null> => {
      if (working.current) return null;
      working.current = true;
      setBusy(label);
      setErr(null);
      try {
        const out = await request<T>(url, body, o.method);
        if (o.done) say("success", o.done);
        return out;
      } catch (e) {
        const why = (e instanceof RequestError && o.explain?.(e)) || errorText(locale, e instanceof RequestError ? e : { code: "internal" });
        if (o.toastError) say("error", why);
        else setErr(why);
        return null;
      } finally {
        working.current = false;
        setBusy(null);
        if (!o.still) router.refresh(); // after a failure too: someone else may have changed it
      }
    },
    [router, say, locale],
  );
  return { act, busy, err, setErr };
}

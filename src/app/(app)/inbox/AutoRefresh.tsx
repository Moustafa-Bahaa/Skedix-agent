"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * While the inbox tab is visible: reloads its data from our database every 20 seconds. Every
 * 5 minutes it also asks whether the scheduler is reading Meta (modules/jobs/refresh.ts), without waiting for it.
 */
export default function AutoRefresh({ every = 20000, syncEvery = 300_000 }: { every?: number; syncEvery?: number }) {
  const router = useRouter();
  useEffect(() => {
    let lastSync = 0;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastSync >= syncEvery) {
        lastSync = Date.now();
        void fetch("/api/sync", { method: "POST" }).catch(() => undefined);
      }
      if (!document.activeElement?.matches("textarea, input")) router.refresh();
    };
    tick();
    const id = setInterval(tick, every);
    return () => clearInterval(id);
  }, [router, every, syncEvery]);
  return null;
}

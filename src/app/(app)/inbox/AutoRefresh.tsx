"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * While the inbox tab is visible: reloads its data every 20 seconds, and every
 * minute asks the server to read new comments from Meta first (see lib/sync.ts).
 */
export default function AutoRefresh({ every = 20000, syncEvery = 60000 }: { every?: number; syncEvery?: number }) {
  const router = useRouter();
  useEffect(() => {
    let lastSync = 0;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        if (Date.now() - lastSync >= syncEvery) {
          lastSync = Date.now();
          await fetch("/api/sync", { method: "POST" }).catch(() => undefined);
        }
        if (!document.activeElement?.matches("textarea, input")) router.refresh();
      } finally {
        busy = false;
      }
    };
    void tick();
    const id = setInterval(tick, every);
    return () => clearInterval(id);
  }, [router, every, syncEvery]);
  return null;
}

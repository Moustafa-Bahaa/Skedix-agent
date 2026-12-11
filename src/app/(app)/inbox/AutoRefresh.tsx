"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the inbox data every 20 seconds while the tab is visible, so new comments show up. */
export default function AutoRefresh({ every = 20000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && !document.activeElement?.matches("textarea, input")) router.refresh();
    }, every);
    return () => clearInterval(id);
  }, [router, every]);
  return null;
}

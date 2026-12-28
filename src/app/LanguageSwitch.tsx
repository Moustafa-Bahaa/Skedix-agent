"use client";

import { useRouter } from "next/navigation";
import { LOCALE_COOKIE, type Locale } from "@/i18n";
import { useLocale } from "@/i18n/client";

/** Each language in its own words, so that a person can find theirs. */
export const LANGUAGES: { id: Locale; name: string }[] = [{ id: "ar", name: "العربية" }, { id: "en", name: "English" }];

/** Kept on this device for a year; the page is made again in the new language where it stands. */
export function useSetLanguage() {
  const router = useRouter();
  const now = useLocale();
  return (to: Locale) => {
    if (to === now) return;
    document.cookie = `${LOCALE_COOKIE}=${to}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
}

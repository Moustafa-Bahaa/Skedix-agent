import { cookies } from "next/headers";
import { cache } from "react";
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE, type Text } from ".";
import { formatFor } from "./format";

/** For pages and layouts. In the browser: client.tsx. */
export const getLocale = cache(async () => {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(chosen) ? chosen : DEFAULT_LOCALE;
});
export const getText = async <T,>(words: Text<T>) => words[await getLocale()];
export const getFormat = async () => formatFor(await getLocale());

"use client";

import { useLocale } from "@/i18n/client";
import { Button } from "@/ui/Button";
import { LANGUAGES, useSetLanguage } from "./LanguageSwitch";

/** On the pages outside the app: goes to the other language, named in its own words. */
export default function PublicLanguage() {
  const now = useLocale();
  const set = useSetLanguage();
  const other = LANGUAGES.find((l) => l.id !== now)!;
  return (
    <Button tone="quiet" size="sm" icon="languages" lang={other.id} onClick={() => set(other.id)}>
      {other.name}
    </Button>
  );
}

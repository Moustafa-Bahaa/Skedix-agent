"use client";

import { useState } from "react";
import { LANGUAGES, useSetLanguage } from "@/app/LanguageSwitch";
import { useFormat, useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { settings } from "@/i18n/text/settings";
import type { Role } from "@/shared/types";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Input } from "@/ui/Field";
import { Fields } from "@/ui/Items";
import { SaveBar } from "@/ui/SaveBar";
import { useAct } from "@/ui/useAct";

export default function Workspace({ ws, role, canEdit }: { ws: { name: string; slug: string; since: string }; role: Role; canEdit: boolean }) {
  const t = useText(settings);
  const c = useText(common);
  const f = useFormat();
  const locale = useLocale();
  const setLanguage = useSetLanguage();
  const { act, busy, err } = useAct();
  const [name, setName] = useState(ws.name);
  return (
    <>
      <Card title={t.language.title} hint={t.language.hint}>
        <div role="group" aria-label={t.language.title} style={{ display: "flex", gap: "var(--space-2)" }}>
          {LANGUAGES.map((l) => (
            <Button key={l.id} aria-pressed={locale === l.id} icon={locale === l.id ? "check" : undefined} lang={l.id} onClick={() => setLanguage(l.id)}>
              {l.name}
            </Button>
          ))}
        </div>
      </Card>
      <Card
        as="form" title={t.workspace.details}
        onSubmit={async (e) => {
          e.preventDefault();
          await act("save", "/api/settings", { name }, { done: c.saved });
        }}
      >
        <Fields>
          <Input label={t.workspace.name} hint={t.workspace.nameHint} dir="auto" required minLength={2} maxLength={60} value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} />
          <Input label={t.workspace.slug} hint={t.workspace.slugHint} dir="ltr" value={ws.slug} disabled readOnly />
          <Input label={t.workspace.since} value={f.day(ws.since)} disabled readOnly />
          <Input label={t.workspace.role} value={c.role[role]} disabled readOnly />
        </Fields>
        {canEdit && <SaveBar dirty={name.trim() !== ws.name && name.trim().length > 1} busy={busy === "save"} err={err} />}
      </Card>
    </>
  );
}

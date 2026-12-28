"use client";

import { useState } from "react";
import { useLocale, useText } from "@/i18n/client";
import { auth } from "@/i18n/text/auth";
import { errorText } from "@/i18n/text/errors";
import { Button } from "@/ui/Button";
import { Input } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import { request, type RequestError } from "@/ui/request";
import s from "../auth.module.css";

/** While typing, a dash may still be the last letter. */
const toSlug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40);

export default function WorkspaceForm() {
  const t = useText(auth).onboarding;
  const locale = useLocale();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<RequestError | null>(null);
  const why = err && errorText(locale, err);
  const aboutSlug = err?.code === "slug_taken" || err?.code === "slug_invalid";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await request("/api/workspaces", { name, slug: slug.replace(/-+$/, "") });
      window.location.assign("/settings?welcome=1"); // stays busy until the page is gone
    } catch (x) {
      setErr(x as RequestError);
      setBusy(false);
    }
  }
  return (
    <form className={s.form} onSubmit={submit}>
      <Input
        label={t.name} required minLength={2} maxLength={60} dir="auto" autoComplete="organization" placeholder={t.namePlaceholder} value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (!touched) setSlug(toSlug(e.target.value).replace(/-+$/, ""));
        }}
      />
      <Input
        label={t.slug} hint={t.slugHint} error={aboutSlug ? why : null} required minLength={2} pattern="[a-z0-9\-]{2,40}" dir="ltr" placeholder="bbcode" value={slug}
        onChange={(e) => {
          setTouched(true);
          setSlug(toSlug(e.target.value));
        }}
      />
      {err && !aboutSlug && <Notice tone="error">{why}</Notice>}
      <Button type="submit" tone="primary" wide busy={busy}>
        {busy ? t.working : t.submit}
      </Button>
    </form>
  );
}

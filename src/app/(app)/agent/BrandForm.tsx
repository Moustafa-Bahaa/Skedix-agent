"use client";

import { useState } from "react";
import { useText } from "@/i18n/client";
import { agent } from "@/i18n/text/agent";
import { common } from "@/i18n/text/common";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Input, Textarea } from "@/ui/Field";
import { Fields, Full } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { SaveBar } from "@/ui/SaveBar";
import { Empty } from "@/ui/State";
import { useAct } from "@/ui/useAct";
import s from "./agent.module.css";

interface Faq {
  id: string;
  question: string;
  examples: string[];
  answer: string;
}
interface Brand {
  description: string;
  audience: string;
  language: string;
  voice: string[];
  sampleCaptions: string[];
  bannedWords: string[];
  praiseReplies: string[];
  defaultHashtags: string[];
  emojiPolicy: string;
  faqs: Faq[];
}

const toLines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean);
const CAPTION_SPLIT = /\n\s*---\s*\n/;
const complete = (f: Faq) => Boolean(f.question.trim() && f.answer.trim());

/** How the brand talks, and the answers to its common questions. Kept in the workspace, saved through /api/settings. */
export default function BrandForm({ brand, canEdit }: { brand: Brand; canEdit: boolean }) {
  const t = useText(agent);
  const c = useText(common);
  const { act, busy, err } = useAct();
  const [b, setB] = useState({
    description: brand.description, audience: brand.audience, language: brand.language, voice: brand.voice.join("\n"), sampleCaptions: brand.sampleCaptions.join("\n---\n"),
    bannedWords: brand.bannedWords.join("\n"), praiseReplies: brand.praiseReplies.join("\n"), defaultHashtags: brand.defaultHashtags.join(" "), emojiPolicy: brand.emojiPolicy,
  });
  // The other ways of asking are typed as one line, so a comma can be typed before the next word.
  const [faqs, setFaqs] = useState(brand.faqs.map((f) => ({ ...f, asked: f.examples.join("، ") })));
  const now = JSON.stringify([b, faqs]);
  const [saved, setSaved] = useState(now);

  const field = (k: keyof typeof b) => ({ value: b[k], disabled: !canEdit, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setB({ ...b, [k]: e.target.value }) });
  const edit = (id: string, patch: Partial<(typeof faqs)[number]>) => setFaqs(faqs.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      brand: {
        description: b.description, audience: b.audience, language: b.language, voice: toLines(b.voice), sampleCaptions: b.sampleCaptions.split(CAPTION_SPLIT).map((x) => x.trim()).filter(Boolean),
        bannedWords: toLines(b.bannedWords), praiseReplies: toLines(b.praiseReplies), defaultHashtags: b.defaultHashtags.split(/\s+/).filter(Boolean), emojiPolicy: b.emojiPolicy,
        faqs: faqs.filter(complete).map(({ id, question, answer, asked }) => ({ id, question, answer, examples: asked.split(/[،,]/).map((x) => x.trim()).filter(Boolean) })),
      },
    };
    if (await act("save", "/api/settings", body, { done: c.saved })) setSaved(now);
  }

  return (
    <form onSubmit={save} className={s.stack}>
      {!canEdit && <Notice>{c.onlyAdmins}</Notice>}
      <Card title={t.brand.title} hint={t.brand.hint}>
        <Fields>
          <Textarea label={t.brand.description} {...field("description")} />
          <Textarea label={t.brand.audience} {...field("audience")} />
          <Textarea label={t.brand.voice} hint={t.brand.voiceHint} {...field("voice")} />
          <Textarea label={t.brand.banned} hint={t.brand.bannedHint} {...field("bannedWords")} />
          <Input label={t.brand.language} dir="auto" {...field("language")} />
          <Input label={t.brand.emoji} dir="auto" {...field("emojiPolicy")} />
          <Full>
            <Textarea label={t.brand.praise} hint={t.brand.praiseHint} {...field("praiseReplies")} />
          </Full>
          <Full>
            <Input label={t.brand.hashtags} dir="auto" {...field("defaultHashtags")} />
          </Full>
          <Full>
            <Textarea label={t.brand.captions} hint={t.brand.captionsHint} rows={6} {...field("sampleCaptions")} />
          </Full>
        </Fields>
      </Card>

      <Card
        title={t.faq.title} hint={t.faq.hint}
        action={
          canEdit && (
            <Button size="sm" icon="plus" onClick={() => setFaqs([...faqs, { id: `faq-${Date.now().toString(36)}`, question: "", examples: [], asked: "", answer: "" }])}>
              {t.faq.add}
            </Button>
          )
        }
      >
        {!faqs.length && <Empty compact icon="circle-help" title={t.faq.empty} />}
        {faqs.map((f, i) => (
          <fieldset key={f.id} className={s.faq}>
            <legend>{t.faq.nth(i + 1)}</legend>
            <Fields>
              <Input label={t.faq.question} dir="auto" value={f.question} disabled={!canEdit} onChange={(e) => edit(f.id, { question: e.target.value })} />
              <Input label={t.faq.examples} hint={t.faq.examplesHint} dir="auto" value={f.asked} disabled={!canEdit} onChange={(e) => edit(f.id, { asked: e.target.value })} />
              <Full>
                <Textarea label={t.faq.answer} value={f.answer} disabled={!canEdit} onChange={(e) => edit(f.id, { answer: e.target.value })} />
              </Full>
            </Fields>
            {canEdit && (
              <div className={s.faqFoot}>
                <Button size="sm" tone="danger" icon="trash-2" onClick={() => setFaqs(faqs.filter((x) => x.id !== f.id))}>
                  {t.faq.remove}
                </Button>
                {!complete(f) && <small>{t.faq.incomplete}</small>}
              </div>
            )}
          </fieldset>
        ))}
      </Card>
      {canEdit && <SaveBar dirty={now !== saved} busy={busy === "save"} err={err} />}
    </form>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { settings } from "@/i18n/text/settings";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Item, Items } from "@/ui/Items";
import { Notice } from "@/ui/Notice";
import { request } from "@/ui/request";
import { Status, Tag } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";
import s from "./settings.module.css";

export default function Telegram({ ready, connected, canEdit }: { ready: boolean; connected: boolean; canEdit: boolean }) {
  const t = useText(settings).telegram;
  const c = useText(common);
  const router = useRouter();
  const { act, busy, err } = useAct();
  const [link, setLink] = useState<string | null>(null);

  async function connect() {
    // Points the bot at this app first; safe to repeat, and the link says if it isn't ready.
    await request("/api/telegram/setup").catch(() => undefined);
    const r = await act<{ url: string }>("connect", "/api/telegram/link", null, { still: true });
    if (r) setLink(r.url);
  }

  return (
    <>
      <Card title={t.title} hint={t.hint} action={ready && <Status tone={connected ? "success" : "neutral"}>{connected ? t.on : t.off}</Status>}>
        {!ready && <Notice tone="warning">{t.notReady}</Notice>}
        {!canEdit && ready && <Notice>{c.onlyAdmins}</Notice>}
        {canEdit && ready && (
          <div className={s.line}>
            {connected ? (
              <Button tone="danger" busy={busy === "stop"} onClick={() => act("stop", "/api/telegram/link", null, { method: "DELETE", done: t.stopped })}>
                {t.stop}
              </Button>
            ) : link ? (
              <>
                <Notice>{t.steps}</Notice>
                {/* A press on a link always opens; a window opened after waiting for the server is often blocked. */}
                <a href={link} target="_blank" rel="noopener noreferrer">
                  {t.open}
                </a>
                <Button size="sm" icon="refresh-cw" onClick={() => router.refresh()}>
                  {t.refresh}
                </Button>
              </>
            ) : (
              <Button tone="primary" icon="send" busy={busy === "connect"} onClick={connect}>
                {busy ? t.connecting : t.connect}
              </Button>
            )}
          </div>
        )}
        {err && <Notice tone="error">{err}</Notice>}
      </Card>
      <Card flush as="div">
        <Items>
          <Item title={t.email} more={t.emailHint} side={<Tag>{c.unavailable}</Tag>} />
        </Items>
      </Card>
    </>
  );
}

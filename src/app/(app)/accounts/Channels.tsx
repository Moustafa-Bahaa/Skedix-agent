"use client";

import { useState } from "react";
import { useFormat, useText } from "@/i18n/client";
import { accounts } from "@/i18n/text/accounts";
import { common } from "@/i18n/text/common";
import { Button, LinkButton } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Confirm } from "@/ui/Dialog";
import { Item, Items } from "@/ui/Items";
import { Empty } from "@/ui/State";
import { Avatar, Status } from "@/ui/Tag";
import { useAct } from "@/ui/useAct";

interface Channel {
  id: string;
  platform: "facebook" | "instagram";
  name: string;
  /** It stopped answering us. `error` is what the platform said. */
  broken: boolean;
  error: string | null;
  syncedAt: string | null;
}

export default function Channels({ channels, canEdit }: { channels: Channel[]; canEdit: boolean }) {
  const t = useText(accounts);
  const c = useText(common);
  const f = useFormat();
  const { act, busy } = useAct();
  const [asking, setAsking] = useState<Channel | null>(null);

  async function disconnect() {
    await act("disconnect", `/api/channels/${asking!.id}`, null, { method: "DELETE", done: t.done, toastError: true });
    setAsking(null);
  }

  return (
    <Card flush as="div">
      {channels.length ? (
        <Items label={t.title}>
          {channels.map((x) => (
            <Item
              key={x.id} lead={<Avatar name={x.name} platform={x.platform} />} title={<bdi>{x.name}</bdi>}
              more={
                <>
                  {c.platform[x.platform]} · {x.broken ? t.brokenHint : x.syncedAt ? t.read(f.dateTime(x.syncedAt)) : t.notRead}
                  {x.broken && x.error && (
                    <details>
                      <summary>{t.reason}</summary>
                      <bdi>{x.error}</bdi>
                    </details>
                  )}
                </>
              }
              side={
                <>
                  <Status tone={x.broken ? "error" : "success"}>{x.broken ? t.broken : t.on}</Status>
                  {canEdit && x.broken && (
                    <LinkButton size="sm" tone="primary" href="/api/channels/connect" reload>
                      {t.reconnect}
                    </LinkButton>
                  )}
                  {canEdit && (
                    <Button size="sm" icon="unlink" disabled={busy !== null} onClick={() => setAsking(x)}>
                      {t.disconnect}
                    </Button>
                  )}
                </>
              }
            />
          ))}
        </Items>
      ) : (
        <Empty icon="link" title={t.empty} action={canEdit && <LinkButton tone="primary" href="/api/channels/connect" reload>{t.connect}</LinkButton>}>
          {t.how}
        </Empty>
      )}
      <Confirm open={asking !== null} title={t.askTitle(asking?.name ?? "")} confirm={t.disconnect} cancel={c.cancel} busy={busy === "disconnect"} onConfirm={disconnect} onCancel={() => setAsking(null)}>
        {t.ask}
      </Confirm>
    </Card>
  );
}

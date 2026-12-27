"use client";

import { useState } from "react";
import { useFormat, useText } from "@/i18n/client";
import { settings } from "@/i18n/text/settings";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Select } from "@/ui/Field";
import { Notice } from "@/ui/Notice";
import { useAct } from "@/ui/useAct";
import s from "./settings.module.css";

/** Collects old comments nobody answered, and queues them for the agent and the quick replies. */
export default function Backlog({ queued, canEdit }: { queued: number; canEdit: boolean }) {
  const t = useText(settings).backlog;
  const f = useFormat();
  const { act, busy, err } = useAct();
  const [posts, setPosts] = useState(10);
  const [note, setNote] = useState<{ done: boolean; text: string } | null>(null);

  async function run() {
    setNote({ done: false, text: t.reading });
    let added = 0;
    let found = 0;
    let waiting = queued;
    // A big post can take more than one pass; each pass skips what it already queued.
    for (let pass = 0; pass < 8; pass++) {
      const r = await act<{ found?: number; added?: number; complete?: boolean; queued?: number }>("collect", "/api/import/unanswered", { posts });
      if (!r) return setNote(null);
      added += r.added ?? 0;
      found = Math.max(found, r.found ?? 0);
      waiting = r.queued ?? waiting;
      if (r.complete) break;
      setNote({ done: false, text: t.progress(found, added) });
    }
    setNote({ done: true, text: added ? t.done(added, f.num(waiting)) : t.none(posts) });
  }

  return (
    <Card title={t.title} hint={t.hint}>
      {queued > 0 && <Notice>{t.queued(queued)}</Notice>}
      {canEdit && (
        <div className={s.line}>
          <Select label={t.posts} value={posts} disabled={busy !== null} onChange={(e) => setPosts(Number(e.target.value))}>
            {[3, 5, 10, 20].map((n) => (
              <option key={n} value={n}>
                {t.last(n)}
              </option>
            ))}
          </Select>
          <Button icon="download" busy={busy === "collect"} onClick={run}>
            {busy ? t.running : t.run}
          </Button>
        </div>
      )}
      {note && <Notice tone={note.done ? "success" : "info"}>{note.text}</Notice>}
      {err && <Notice tone="error">{err}</Notice>}
    </Card>
  );
}

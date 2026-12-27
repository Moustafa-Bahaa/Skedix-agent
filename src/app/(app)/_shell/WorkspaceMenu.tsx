"use client";

import { useLocale, useText } from "@/i18n/client";
import { common } from "@/i18n/text/common";
import { errorText } from "@/i18n/text/errors";
import { shell } from "@/i18n/text/shell";
import type { Role } from "@/shared/types";
import { Icon } from "@/ui/Icon";
import { Menu } from "@/ui/Menu";
import { request, type RequestError } from "@/ui/request";
import { initial } from "@/ui/Tag";
import { useToast } from "@/ui/Toast";
import s from "./shell.module.css";

export interface WorkspaceOption {
  id: string;
  name: string;
  role: Role;
}

/** Which client we are working for, and moving to another. */
export default function WorkspaceMenu({ current, options }: { current: WorkspaceOption; options: WorkspaceOption[] }) {
  const t = useText(shell);
  const { role } = useText(common);
  const locale = useLocale();
  const say = useToast();

  async function go(id: string) {
    if (id === current.id) return;
    try {
      await request("/api/workspaces/switch", { id });
      window.location.assign("/inbox"); // everything on screen belongs to the other one: start clean
    } catch (e) {
      say("error", errorText(locale, e as RequestError));
    }
  }

  return (
    <Menu
      label={t.workspaces} named align="start" className={s.workspace}
      trigger={
        <>
          <span className={s.wsMark} aria-hidden="true"><bdi>{initial(current.name)}</bdi></span>
          <span className={s.sr}>{t.workspace}: </span>
          <span className={s.wsName}>
            <b><bdi>{current.name}</bdi></b>
            <small>{role[current.role]}</small>
          </span>
          <Icon name="chevron-down" size={16} />
        </>
      }
      items={[
        { id: "h", heading: t.workspaces },
        ...options.map((o) => ({ id: o.id, label: o.name, hint: role[o.role], on: o.id === current.id, onSelect: () => void go(o.id) })),
        { id: "new", label: t.newWorkspace, icon: "plus" as const, href: "/onboarding?new=1" },
      ]}
    />
  );
}

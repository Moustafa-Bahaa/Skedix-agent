import { signupConfig } from "@/config";
import type { SessionUser } from "./auth";

/** Whether anybody may start here. Until launch only the people the owner names may (SIGNUPS_ALLOWED). */
export const signupsOpen = (): boolean => signupConfig().open;

/**
 * Who may create a workspace: anyone when sign-ups are open. When closed, whoever is in one already, and the
 * emails on the list once they were confirmed: anybody can type somebody else's address.
 */
export function mayStart(user: SessionUser, memberships: number): boolean {
  const { open, allowed } = signupConfig();
  return open || memberships > 0 || Boolean(user.confirmed && user.email && allowed.includes(user.email.toLowerCase()));
}

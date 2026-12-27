import { mayDecide, membersMaySend } from "@/modules/policy/settings";
import type { ApprovalRow, DraftRow, Role, WorkspaceRow } from "@/shared/types";
import { replyRisk, type Place } from "./requests";

/** Whether someone's reply may leave without anyone else saying yes. Asked again at the door (deliver.ts), with the policy as it is then. */

export interface Person {
  id: string | null;
  role: Role;
}

/** What drafts written by a person carry instead of a model's name. */
export const PERSON = "person";

/**
 * Owners and admins may send. A member may send the agent's draft, word for word, when the
 * policy lets members decide replies of its risk. Words a person typed can't be weighed that
 * way, so they are free only when nothing at all is kept for admins.
 */
export function maySend(ws: Pick<WorkspaceRow, "policy">, by: Person, place: Place, text: string, draft: DraftRow | null, open: ApprovalRow | null): boolean {
  if (by.role !== "member") return true;
  if (!draft || draft.model === PERSON || text !== draft.text.trim()) return membersMaySend(ws);
  return mayDecide(ws, by.role, replyRisk(place, text).level) && (!open || mayDecide(ws, by.role, open.risk));
}

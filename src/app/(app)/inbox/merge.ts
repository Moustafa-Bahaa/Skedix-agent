import type { InboxRow } from "@/modules/inbox/list";

/** Newest first; two at the same moment by id, as the database orders them. */
const time = (at: string) => {
  // Date keeps milliseconds; the database keeps microseconds.
  const micro = at.match(/\.\d{3}(\d{1,3})/)?.[1].padEnd(3, "0") ?? "0";
  return Date.parse(at) + Number(micro) / 1000;
};
export const inOrder = (a: InboxRow, b: InboxRow) => time(b.at) - time(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * The list after the newest page was read again while older ones are on screen. The new page is
 * right about everything down to its last row; below that, what was loaded stays, including rows
 * the newcomers pushed off the page. A row that is missing from the part the page covers has left the list.
 */
export function merge(newest: InboxRow[], shown: InboxRow[]): InboxRow[] {
  const last = newest.at(-1);
  if (!last) return [];
  const ids = new Set(newest.map((r) => r.id));
  return [...newest, ...shown.filter((r) => !ids.has(r.id) && inOrder(last, r) < 0)].sort(inOrder);
}

/** Adds a page of older ones. */
export function append(shown: InboxRow[], older: InboxRow[]): InboxRow[] {
  const ids = new Set(shown.map((r) => r.id));
  return [...shown, ...older.filter((r) => !ids.has(r.id))].sort(inOrder);
}

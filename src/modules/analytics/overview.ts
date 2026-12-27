import { listConversationFacts, type ConversationFacts } from "@/lib/db";
import { isStuck, WAITING } from "@/modules/conversations/rules";

export interface Overview {
  /** New conversations per day, oldest first (Cairo days). */
  days: { day: string; count: number }[];
  today: number;
  week: number;
  /** Closed with no work from the owner: auto replies, automation keywords, empty comments. */
  handledForYou: number;
  /** Answered by the owner (from Skedix or the Meta apps). */
  youAnswered: number;
  waiting: number;
  byCategory: { key: string; count: number }[];
  /** The database gives at most this many rows at once: there may be more than were counted. */
  capped: boolean;
}

const MOST_ROWS = 1000;

const CAIRO = "Africa/Cairo";
const dayKey = (iso: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO }).format(new Date(iso));

/** Numbers for the inbox overview: what came in lately and who handled it. */
export async function inboxOverview(workspaceId: string, now = new Date(), days = 7): Promise<Overview> {
  return summarize(await listConversationFacts(workspaceId, new Date(now.getTime() - days * 86400_000).toISOString()), now, days);
}

/** The arithmetic behind inboxOverview, without a database. */
export function summarize(rows: ConversationFacts[], now: Date, length = 7): Overview {
  const days: { day: string; count: number }[] = [];
  for (let i = length - 1; i >= 0; i--) days.push({ day: dayKey(new Date(now.getTime() - i * 86400_000)), count: 0 });
  const index = new Map(days.map((d, i) => [d.day, i]));
  const cats: Record<string, number> = {};
  let handledForYou = 0;
  let youAnswered = 0;
  let waiting = 0;
  for (const r of rows) {
    const i = index.get(dayKey(r.created_at));
    if (i !== undefined) days[i].count++;
    if (r.category) cats[r.category] = (cats[r.category] ?? 0) + 1;
    const auto = r.decision_reason?.startsWith("auto:");
    if (r.status === "auto_replied" || r.status === "ignored" || (r.status === "done" && auto)) handledForYou++;
    else if (r.status === "replied" || r.status === "done") youAnswered++;
    else if (WAITING.includes(r.status) || isStuck(r, now.getTime())) waiting++;
  }
  return {
    days,
    today: days.at(-1)?.count ?? 0,
    week: rows.length,
    handledForYou,
    youAnswered,
    waiting,
    byCategory: Object.entries(cats)
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count),
    capped: rows.length >= MOST_ROWS,
  };
}

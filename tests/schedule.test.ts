import { describe, expect, it } from "vitest";
import { isReportDue, lastScheduledRun } from "../src/lib/schedule";
import { isCronAuthorized } from "../src/lib/cron-auth";

const PATTERN = "0 10 * * 6"; // Saturday 10:00
const TZ = "Africa/Cairo"; // UTC+2 in December
const SAT = new Date("2026-12-12T08:00:00Z"); // Saturday 10:00 Cairo

describe("lastScheduledRun", () => {
  it("finds the previous Saturday 10:00 Cairo time", () => {
    const now = new Date("2026-12-14T12:00:00Z"); // Monday
    expect(lastScheduledRun(PATTERN, TZ, now).toISOString()).toBe(SAT.toISOString());
  });
});

describe("isReportDue (daily Vercel cron at 08:00-08:59 UTC)", () => {
  it("is due on Saturday's run when no report was written since", () => {
    const now = new Date("2026-12-12T08:37:00Z");
    const r = isReportDue({ pattern: PATTERN, tz: TZ, now, lastReportAt: new Date("2026-12-05T08:20:00Z") });
    expect(r.due).toBe(true);
    expect(r.scheduledAt.toISOString()).toBe(SAT.toISOString());
  });

  it("is not due twice: a report written after the scheduled time stops it", () => {
    const now = new Date("2026-12-12T08:50:00Z");
    const r = isReportDue({ pattern: PATTERN, tz: TZ, now, lastReportAt: new Date("2026-12-12T08:38:00Z") });
    expect(r.due).toBe(false);
  });

  it("catches up on Sunday if Saturday's run was missed", () => {
    const now = new Date("2026-12-13T08:10:00Z");
    expect(isReportDue({ pattern: PATTERN, tz: TZ, now, lastReportAt: null }).due).toBe(true);
  });

  it("is not due on a weekday", () => {
    const now = new Date("2026-12-16T08:10:00Z"); // Wednesday
    expect(isReportDue({ pattern: PATTERN, tz: TZ, now, lastReportAt: null }).due).toBe(false);
  });
});

describe("isCronAuthorized", () => {
  it("accepts the exact bearer secret", () => {
    expect(isCronAuthorized("Bearer s3cretvalue123456", "s3cretvalue123456")).toBe(true);
  });
  it("rejects a wrong or missing secret", () => {
    expect(isCronAuthorized("Bearer nope", "s3cretvalue123456")).toBe(false);
    expect(isCronAuthorized(null, "s3cretvalue123456")).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
  });
});

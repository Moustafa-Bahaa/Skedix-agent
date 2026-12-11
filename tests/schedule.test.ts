import { describe, expect, it } from "vitest";
import { isReportMissed, lastScheduledRun } from "../src/lib/schedule";

const PATTERN = "0 10 * * 6"; // Saturday 10:00
const TZ = "Africa/Cairo"; // UTC+2 in December

describe("lastScheduledRun", () => {
  it("finds the previous Saturday 10:00 Cairo time", () => {
    const now = new Date("2026-12-14T12:00:00Z"); // Monday
    expect(lastScheduledRun(PATTERN, TZ, now).toISOString()).toBe("2026-12-12T08:00:00.000Z");
  });
});

describe("isReportMissed", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const trackedSince = new Date("2026-12-01T00:00:00Z");

  it("is missed when the last report is older than the scheduled time", () => {
    const r = isReportMissed({ pattern: PATTERN, tz: TZ, now, trackedSince, lastReportAt: new Date("2026-12-05T08:01:00Z") });
    expect(r.missed).toBe(true);
  });

  it("is not missed when a report was written after the scheduled time", () => {
    const r = isReportMissed({ pattern: PATTERN, tz: TZ, now, trackedSince, lastReportAt: new Date("2026-12-12T08:00:30Z") });
    expect(r.missed).toBe(false);
  });

  it("is missed when no report exists yet but the service ran before that Saturday", () => {
    const r = isReportMissed({ pattern: PATTERN, tz: TZ, now, trackedSince, lastReportAt: null });
    expect(r.missed).toBe(true);
  });

  it("does not catch up on a brand new deploy", () => {
    const r = isReportMissed({ pattern: PATTERN, tz: TZ, now, trackedSince: now, lastReportAt: null });
    expect(r.missed).toBe(false);
  });
});

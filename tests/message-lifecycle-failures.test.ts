import { describe, expect, it } from "vitest";
import { DatabaseError } from "../src/shared/errors";
import { classifyFailure, isDeletedMessageFailure } from "../src/modules/events/failures";

describe("message lifecycle database failure classification", () => {
  it("treats deleted message as terminal without exposing database content", () => {
    const err = new DatabaseError("synthetic private marker", "SK005");
    expect(isDeletedMessageFailure(err)).toBe(true);
    expect(classifyFailure(err)).toEqual({ kind: "refused", retryable: false, message: "message deleted" });
  });
  it("never treats an arbitrary provider error code as a tombstone", () => {
    expect(isDeletedMessageFailure({ code: "SK005" })).toBe(false);
    expect(isDeletedMessageFailure(new DatabaseError("synthetic", "23505"))).toBe(false);
  });
  it("requires a scoped reread instead of blindly retrying ownership conflicts", () => {
    expect(classifyFailure(new DatabaseError("synthetic private marker", "SK004"))).toEqual({ kind: "refused", retryable: false, message: "message identity or connection changed" });
  });
  it("classifies deadlock as retryable without returning SQL or private content", () => {
    expect(classifyFailure(new DatabaseError("synthetic SQL marker", "40P01"))).toEqual({ kind: "database", retryable: true, message: "database transaction conflicted" });
  });
});

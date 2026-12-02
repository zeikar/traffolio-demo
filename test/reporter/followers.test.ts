import { describe, expect, it } from "vitest";
import { followersLine } from "../../src/reporter/followers.js";

const line = (followers: Record<string, number>) => followersLine({ schemaVersion: 1, followers });

describe("followersLine", () => {
  it("is null without a snapshot", () => {
    expect(followersLine(undefined)).toBeNull();
    expect(line({})).toBeNull();
  });

  it("shows no change for a single snapshot", () => {
    expect(line({ "2026-12-02": 35 })).toBe("Followers: 35 as of 2026-12-02");
  });

  it("measures from the newest snapshot at least 30 days older", () => {
    expect(line({ "2026-10-01": 10, "2026-11-01": 33, "2026-11-02": 34, "2026-11-03": 30, "2026-12-02": 36 })).toBe(
      "Followers: 36 as of 2026-12-02 (+2 since 2026-11-02)",
    );
    // No run on 2026-11-02: the one before it, named.
    expect(line({ "2026-11-01": 33, "2026-11-03": 30, "2026-12-02": 36 })).toBe(
      "Followers: 36 as of 2026-12-02 (+3 since 2026-11-01)",
    );
  });

  it("measures from the first snapshot while the history is shorter than 30 days", () => {
    expect(line({ "2026-11-30": 36, "2026-12-02": 35 })).toBe("Followers: 35 as of 2026-12-02 (-1 since 2026-11-30)");
    expect(line({ "2026-11-30": 35, "2026-12-02": 35 })).toBe(
      "Followers: 35 as of 2026-12-02 (no change since 2026-11-30)",
    );
  });
});

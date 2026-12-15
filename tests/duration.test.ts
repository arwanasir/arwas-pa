import { describe, expect, it } from "vitest";
import { formatDuration, parseDuration } from "../src/core/duration.js";

describe("parseDuration", () => {
  it("parses units", () => {
    expect(parseDuration("30m")).toBe(30 * 60_000);
    expect(parseDuration("2h")).toBe(2 * 3_600_000);
    expect(parseDuration("1d")).toBe(86_400_000);
    expect(parseDuration("1h30m")).toBe(90 * 60_000);
    expect(parseDuration("45")).toBe(45 * 60_000);
  });
  it("rejects junk", () => {
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("soon")).toBeNull();
    expect(parseDuration("2x")).toBeNull();
    expect(parseDuration("0m")).toBeNull();
  });
  it("formats", () => {
    expect(formatDuration(90 * 60_000)).toBe("1h 30m");
  });
});

import { describe, expect, test } from "bun:test";
import { compareContestsForDisplay, formatContestStartTime } from "./contest-time";
import type { Contest } from "../api";

function localDateText(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getMonth() + 1}-${date.getDate()}`;
}

describe("formatContestStartTime", () => {
  const now = new Date(2030, 0, 1, 12, 0).getTime();

  test("shows date and time for an upcoming contest", () => {
    const start = new Date(2030, 0, 2, 18, 30).getTime();
    expect(formatContestStartTime(start / 1000, "upcoming", now)).toBe("1-2 18:30");
  });

  test("hides past contests in upcoming mode but keeps their date in all mode", () => {
    const start = new Date(2029, 11, 31, 18, 30).getTime();
    expect(formatContestStartTime(start / 1000, "upcoming", now)).toBeNull();
    expect(formatContestStartTime(start / 1000, "all", now)).toBe(localDateText(start));
  });

  test("hides disabled and invalid timestamps", () => {
    expect(formatContestStartTime(1_000, "off", now)).toBeNull();
    expect(formatContestStartTime(0, "all", now)).toBeNull();
    expect(formatContestStartTime(Number.NaN, "all", now)).toBeNull();
  });
});

describe("compareContestsForDisplay", () => {
  const now = new Date(2030, 0, 1, 12, 0).getTime();
  const contest = (id: number, phase: string, start: number): Contest => ({
    id,
    name: String(id),
    phase,
    durationSeconds: 7200,
    startTimeSeconds: start / 1000,
    type: "CF",
  });

  test("puts upcoming contests first and nearest start first", () => {
    const contests = [
      contest(2256, "FINISHED", new Date(2029, 11, 31, 18).getTime()),
      contest(2257, "BEFORE", new Date(2030, 0, 3, 18).getTime()),
      contest(2251, "BEFORE", new Date(2030, 0, 2, 18).getTime()),
    ];
    contests.sort((a, b) => compareContestsForDisplay(a, b, now));
    expect(contests.map((item) => item.id)).toEqual([2251, 2257, 2256]);
  });
});

import { expect, test } from "bun:test";
import {
  contestSubmitUrl,
  isContestSubmissionResultUrl,
  isContestSubmitFormUrl,
} from "./submission-navigation";

const origin = "http://localhost:3000";

test("contestSubmitUrl: builds the stable contest-scoped form and preserves problem context", () => {
  expect(contestSubmitUrl(2252)).toBe("https://codeforces.com/contest/2252/submit");
  expect(contestSubmitUrl(2252, "B2")).toBe("https://codeforces.com/contest/2252/submit?contestId=2252&problemIndex=B2");
});

test("contestSubmitUrl: rejects invalid contest ids", () => {
  for (const id of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => contestSubmitUrl(id)).toThrow();
  }
});

test("isContestSubmitFormUrl: accepts only the expected direct contest form", () => {
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/2252/submit", 2252)).toBe(true);
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/2252/submit/?locale=en#form", 2252)).toBe(true);
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/2254/submit", 2252)).toBe(false);
  expect(isContestSubmitFormUrl("https://codeforces.com/problemset/submit?contestId=2252", 2252)).toBe(false);
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/2252/my", 2252)).toBe(false);
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/2252/status", 2252)).toBe(false);
});

test("isContestSubmissionResultUrl: accepts only the expected contest My submissions page", () => {
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2252/my", 2252)).toBe(true);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2252/my/?locale=en#top", 2252)).toBe(true);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2254/my", 2252)).toBe(false);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2252/status", 2252)).toBe(false);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2252/my/extra", 2252)).toBe(false);
  expect(isContestSubmissionResultUrl("https://codeforces.com/problemset/status", 2252)).toBe(false);
});

test("submission URL checks ignore query/fragment bait and reject lookalike origins", () => {
  const bait = "https://codeforces.com/enter?back=/contest/2252/my#/contest/2252/submit";
  expect(isContestSubmissionResultUrl(bait, 2252)).toBe(false);
  expect(isContestSubmitFormUrl(bait, 2252)).toBe(false);

  for (const value of [
    "http://codeforces.com/contest/2252/my",
    "https://www.codeforces.com/contest/2252/my",
    "https://codeforces.com.evil.test/contest/2252/my",
    "https://user@codeforces.com/contest/2252/my",
    "https://codeforces.com:444/contest/2252/my",
    "not a URL",
    "javascript:/contest/2252/my",
  ]) {
    expect(isContestSubmissionResultUrl(value, 2252)).toBe(false);
  }
});

test("submission URL checks support only same-origin /cf proxy paths", () => {
  expect(isContestSubmitFormUrl("/cf/contest/2252/submit", 2252, origin)).toBe(true);
  expect(isContestSubmissionResultUrl("/cf/contest/2252/my", 2252, origin)).toBe(true);
  expect(isContestSubmissionResultUrl("http://localhost:3000/cf/contest/2252/my?x=1", 2252, origin)).toBe(true);

  expect(isContestSubmissionResultUrl("http://user@localhost:3000/cf/contest/2252/my", 2252, origin)).toBe(false);
  expect(isContestSubmissionResultUrl("https://evil.test/cf/contest/2252/my", 2252, origin)).toBe(false);
  expect(isContestSubmissionResultUrl("/contest/2252/my", 2252, origin)).toBe(false);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/2252/my//", 2252)).toBe(false);
  expect(isContestSubmissionResultUrl("/cf/problemset/status", 2252, origin)).toBe(false);
  expect(isContestSubmissionResultUrl("/cf/contest/2254/my", 2252, origin)).toBe(false);
});

test("submission URL checks return false for invalid expected contest ids", () => {
  expect(isContestSubmitFormUrl("https://codeforces.com/contest/1/submit", 0)).toBe(false);
  expect(isContestSubmissionResultUrl("https://codeforces.com/contest/1/my", NaN)).toBe(false);
});

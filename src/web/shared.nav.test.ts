import { test, expect } from "bun:test";
import type { Contest, Problem } from "../api";
import type { NavState, Route } from "./shared";
import { isContentRoute, sameRoute, mainReturnRoute, upRoute, backRoute } from "./shared";

const contest = (id: number): Contest => ({
  id,
  name: `Contest ${id}`,
  phase: "FINISHED",
  durationSeconds: 7200,
  startTimeSeconds: 0,
  type: "CF",
});

const problem = (contestId: number, index: string): Problem => ({
  contestId,
  index,
  name: `Problem ${index}`,
  type: "PROGRAMMING",
  points: 500,
  tags: [],
  rating: 1200,
});

const rContests: Route = { kind: "contests" };
const rSettings: Route = { kind: "settings" };
const rStats: Route = { kind: "stats" };
const rFriends: Route = { kind: "friends" };
const rProblems = (id: number): Route => ({ kind: "problems", contest: contest(id) });
const rProblem = (id: number, idx: string): Route => ({ kind: "problem", contest: contest(id), problem: problem(id, idx) });

const nav = (page: Route, tab: NavState["tab"] = null): NavState => ({ page, tab });

// ---- isContentRoute ----

test("isContentRoute: problem and problems are content", () => {
  expect(isContentRoute(rProblem(1, "A"))).toBe(true);
  expect(isContentRoute(rProblems(1))).toBe(true);
});

test("isContentRoute: contests / settings / stats / friends are not content", () => {
  expect(isContentRoute(rContests)).toBe(false);
  expect(isContentRoute(rSettings)).toBe(false);
  expect(isContentRoute(rStats)).toBe(false);
  expect(isContentRoute(rFriends)).toBe(false);
});

// ---- sameRoute ----

test("sameRoute: different kinds never match", () => {
  expect(sameRoute(rContests, rSettings)).toBe(false);
  expect(sameRoute(rProblem(1, "A"), rProblems(1))).toBe(false);
  expect(sameRoute(rFriends, rStats)).toBe(false);
});

test("sameRoute: contests/settings/stats/friends match on kind alone", () => {
  expect(sameRoute(rContests, { kind: "contests" })).toBe(true);
  expect(sameRoute(rStats, { kind: "stats" })).toBe(true);
  expect(sameRoute(rFriends, { kind: "friends" })).toBe(true);
});

test("sameRoute: problems compares contest id", () => {
  expect(sameRoute(rProblems(10), rProblems(10))).toBe(true);
  expect(sameRoute(rProblems(10), rProblems(11))).toBe(false);
});

test("sameRoute: problem compares contest id and problem index", () => {
  expect(sameRoute(rProblem(10, "A"), rProblem(10, "A"))).toBe(true);
  expect(sameRoute(rProblem(10, "A"), rProblem(10, "B"))).toBe(false);
  expect(sameRoute(rProblem(10, "A"), rProblem(11, "A"))).toBe(false);
});

// ---- mainReturnRoute ----

test("mainReturnRoute: present is content → return it", () => {
  const present = nav(rProblem(1, "A"), "standings");
  expect(mainReturnRoute(present, [nav(rContests)])).toEqual(rProblem(1, "A"));
});

test("mainReturnRoute: scans back to nearest content when present is not content", () => {
  // contests → problems(1) → problem(1,A) → settings, then Main
  const past = [nav(rContests), nav(rProblems(1)), nav(rProblem(1, "A"))];
  const present = nav(rSettings);
  expect(mainReturnRoute(present, past)).toEqual(rProblem(1, "A"));
});

test("mainReturnRoute: problem and problems have equal priority — nearest wins", () => {
  // Nearest content is the problems list (opened after the problem).
  const past = [nav(rProblem(1, "A")), nav(rProblems(2))];
  const present = nav(rStats);
  expect(mainReturnRoute(present, past)).toEqual(rProblems(2));
});

test("mainReturnRoute: nearest content is a problem when it came last", () => {
  const past = [nav(rProblems(2)), nav(rProblem(3, "C"))];
  const present = nav(rStats);
  expect(mainReturnRoute(present, past)).toEqual(rProblem(3, "C"));
});

test("mainReturnRoute: no content anywhere → contests fallback", () => {
  const past = [nav(rContests), nav(rSettings)];
  const present = nav(rStats);
  expect(mainReturnRoute(present, past)).toEqual({ kind: "contests" });
});

test("mainReturnRoute: empty history on contests → contests", () => {
  expect(mainReturnRoute(nav(rContests), [])).toEqual({ kind: "contests" });
});

test("mainReturnRoute: tab overlaid on content page returns the underlying content", () => {
  // Reading problem(5,B), opened My-subs tab: present.page is still the problem.
  const present = nav(rProblem(5, "B"), "mysubs");
  const past = [nav(rContests), nav(rProblems(5)), nav(rProblem(5, "B"))];
  expect(mainReturnRoute(present, past)).toEqual(rProblem(5, "B"));
});

// ---- upRoute (topbar Back ‹ "up one level") ----

test("upRoute: problem → that contest's problem list", () => {
  expect(upRoute(rProblem(7, "C"))).toEqual(rProblems(7));
});

test("upRoute: problems → contest list (home)", () => {
  expect(upRoute(rProblems(7))).toEqual({ kind: "contests" });
});

test("upRoute: contests is the top — nowhere further up", () => {
  expect(upRoute(rContests)).toBeNull();
});

test("upRoute: settings / stats step up to the contest list (home)", () => {
  expect(upRoute(rSettings)).toEqual({ kind: "contests" });
  expect(upRoute(rStats)).toEqual({ kind: "contests" });
});

test("upRoute: problem → problems → contests chain (skips the bottom tabs)", () => {
  // The user's flow: Main → problem statement, Back → problem list, Back → home.
  const step1 = upRoute(rProblem(9, "A"));
  expect(step1).toEqual(rProblems(9));
  const step2 = upRoute(step1!);
  expect(step2).toEqual({ kind: "contests" });
  expect(upRoute(step2!)).toBeNull();
});

// ---- backRoute (topbar Back ‹ target: overlay-aware) ----

test("backRoute: Stats overlay opened from a problem → back to that problem, NOT home", () => {
  // Regression: reading problem(1,A), opened Stats, then Back. Must return to the
  // problem, not jump straight to the contest list.
  const past = [nav(rContests), nav(rProblems(1)), nav(rProblem(1, "A"))];
  expect(backRoute(nav(rStats), past)).toEqual(rProblem(1, "A"));
});

test("backRoute: Friends overlay opened from a problem → back to that problem", () => {
  const past = [nav(rContests), nav(rProblems(1)), nav(rProblem(1, "A"))];
  expect(backRoute(nav(rFriends), past)).toEqual(rProblem(1, "A"));
});

test("backRoute: Settings overlay opened from a problem list → back to that list", () => {
  const past = [nav(rContests), nav(rProblems(3))];
  expect(backRoute(nav(rSettings), past)).toEqual(rProblems(3));
});

test("backRoute: Stats/Settings with no content ever opened → contest list", () => {
  expect(backRoute(nav(rStats), [nav(rContests)])).toEqual({ kind: "contests" });
  expect(backRoute(nav(rSettings), [])).toEqual({ kind: "contests" });
});

test("backRoute: an open CF tab closes to the content page beneath it", () => {
  // Standings tab overlaid on problem(2,B): present.page is still the problem.
  const present = nav(rProblem(2, "B"), "standings");
  const past = [nav(rContests), nav(rProblems(2)), nav(rProblem(2, "B"))];
  expect(backRoute(present, past)).toEqual(rProblem(2, "B"));
});

test("backRoute: tab opened from a chrome page falls back to nearest content in history", () => {
  // My-subs tab overlaid while on Settings, but a problem was read earlier.
  const past = [nav(rProblems(4)), nav(rProblem(4, "D")), nav(rSettings)];
  const present = nav(rSettings, "mysubs");
  expect(backRoute(present, past)).toEqual(rProblem(4, "D"));
});

test("backRoute: no overlay → walks the content hierarchy one step (problem → list)", () => {
  expect(backRoute(nav(rProblem(6, "A")), [])).toEqual(rProblems(6));
  expect(backRoute(nav(rProblems(6)), [])).toEqual({ kind: "contests" });
});

test("backRoute: contest list with no overlay is the top — null (Back disabled)", () => {
  expect(backRoute(nav(rContests), [nav(rContests)])).toBeNull();
});

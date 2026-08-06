import { test, expect } from "bun:test";
import {
  DEFAULT_JUDGE_PORT,
  buildCompanionProblem,
  normalizeJudgePort,
  parseMemoryLimitMb,
  parseTimeLimitMs,
  problemUrl,
  sendToJudge,
} from "./vscode-judge";

test("parses Codeforces time limits into milliseconds", () => {
  expect(parseTimeLimitMs("2 seconds")).toBe(2000);
  expect(parseTimeLimitMs("1 second")).toBe(1000);
  expect(parseTimeLimitMs("1.5 seconds")).toBe(1500);
  // Millisecond spelling shows up on mirrors, not on CF itself.
  expect(parseTimeLimitMs("500 ms")).toBe(500);
  // Anything unparseable must not produce 0 — the extension would take it.
  expect(parseTimeLimitMs("")).toBe(1000);
  expect(parseTimeLimitMs(undefined)).toBe(1000);
  expect(parseTimeLimitMs("no limit")).toBe(1000);
});

test("parses Codeforces memory limits into megabytes", () => {
  expect(parseMemoryLimitMb("256 megabytes")).toBe(256);
  expect(parseMemoryLimitMb("1024 megabytes")).toBe(1024);
  expect(parseMemoryLimitMb("1 gigabyte")).toBe(1024);
  expect(parseMemoryLimitMb("")).toBe(256);
  expect(parseMemoryLimitMb(undefined)).toBe(256);
});

test("clamps the companion port to a usable value", () => {
  expect(normalizeJudgePort(27121)).toBe(27121);
  expect(normalizeJudgePort("8080")).toBe(8080);
  expect(normalizeJudgePort(0)).toBe(DEFAULT_JUDGE_PORT);
  expect(normalizeJudgePort(99999)).toBe(DEFAULT_JUDGE_PORT);
  expect(normalizeJudgePort(undefined)).toBe(DEFAULT_JUDGE_PORT);
  expect(normalizeJudgePort("nope")).toBe(DEFAULT_JUDGE_PORT);
});

test("builds URLs the extension's filename matcher accepts", () => {
  // The extension matches /contest/<id>/problem/<index> and the gym variant to
  // derive a short filename; anything else silently falls back to the name.
  expect(problemUrl(1234, "C")).toBe("https://codeforces.com/contest/1234/problem/C");
  expect(problemUrl(104567, "A")).toBe("https://codeforces.com/gym/104567/problem/A");
  expect(/\/contest\/(\d+)\/problem\/(\w+)/.test(problemUrl(1234, "C"))).toBe(true);
  expect(/\/gym\/(\d+)\/problem\/(\w+)/.test(problemUrl(104567, "A"))).toBe(true);
});

test("builds a Competitive Companion payload from a parsed statement", () => {
  const p = buildCompanionProblem(
    {
      contestId: 4,
      index: "A",
      title: "A. Watermelon",
      name: "Watermelon",
      contestName: "Codeforces Beta Round 4 (Div. 2)",
      timeLimit: "1 second",
      memoryLimit: "64 megabytes",
      samples: [{ input: "8", output: "YES" }],
    },
    "batch-1",
  );
  expect(p.name).toBe("A. Watermelon");
  expect(p.group).toBe("Codeforces - Codeforces Beta Round 4 (Div. 2)");
  expect(p.url).toBe("https://codeforces.com/contest/4/problem/A");
  expect(p.timeLimit).toBe(1000);
  expect(p.memoryLimit).toBe(64);
  expect(p.tests).toEqual([{ input: "8", output: "YES" }]);
  expect(p.testType).toBe("single");
  expect(p.input).toEqual({ type: "stdin" });
  expect(p.output).toEqual({ type: "stdout" });
  expect(p.languages.java.taskClass).toBe("AWatermelon");
  expect(p.batch).toEqual({ id: "batch-1", size: 1 });
  expect(p.interactive).toBe(false);
});

test("falls back to index + name when the statement title is missing", () => {
  const p = buildCompanionProblem(
    { contestId: 1, index: "B", name: "Spreadsheets", samples: [] },
    "b",
  );
  expect(p.name).toBe("B. Spreadsheets");
  expect(p.group).toBe("Codeforces");
  expect(p.tests).toEqual([]);
  // Defaults still have to be sane, or the extension writes a 0ms/0MB problem.
  expect(p.timeLimit).toBe(1000);
  expect(p.memoryLimit).toBe(256);
});

test("tolerates a statement with malformed samples", () => {
  const p = buildCompanionProblem(
    {
      contestId: 2,
      index: "A",
      samples: [{ input: "1", output: undefined as any }, undefined as any],
    },
    "c",
  );
  expect(p.tests).toEqual([
    { input: "1", output: "" },
    { input: "", output: "" },
  ]);
});

// ---- wire format, against a stand-in for the extension's listener ----

test("delivers the problem to a companion listener as a new-problem POST", async () => {
  let seen: { method: string; body: any; cphSubmit: string | null } | null = null;
  const srv = Bun.serve({
    port: 0,
    async fetch(req) {
      seen = {
        method: req.method,
        body: await req.json(),
        // The extension routes on this header: present => "submit result",
        // absent => "new problem". Sending it would silently do the wrong thing.
        cphSubmit: req.headers.get("cph-submit"),
      };
      return new Response(JSON.stringify({ empty: true }));
    },
  });
  try {
    const problem = buildCompanionProblem(
      {
        contestId: 4, index: "A", title: "A. Watermelon",
        timeLimit: "1 second", memoryLimit: "64 megabytes",
        samples: [{ input: "8", output: "YES" }],
      },
      "batch-x",
    );
    const res = await sendToJudge(problem, srv.port!);
    expect(res.ok).toBe(true);
    expect(seen!.method).toBe("POST");
    expect(seen!.cphSubmit).toBeNull();
    expect(seen!.body).toEqual(problem);
  } finally {
    await srv.stop(true);
  }
});

test("reports a closed port as 'refused' so the UI can name the remedy", async () => {
  // Bind, read the port, release it: a port nothing is listening on.
  const probe = Bun.serve({ port: 0, fetch: () => new Response("") });
  const deadPort = probe.port!;
  await probe.stop(true);

  const res = await sendToJudge(
    buildCompanionProblem({ contestId: 4, index: "A", samples: [] }, "d"),
    deadPort,
  );
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.code).toBe("refused");
});

test("surfaces a non-2xx answer as an http failure", async () => {
  const srv = Bun.serve({ port: 0, fetch: () => new Response("nope", { status: 500 }) });
  try {
    const res = await sendToJudge(
      buildCompanionProblem({ contestId: 4, index: "A", samples: [] }, "e"),
      srv.port!,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("http");
      expect(res.detail).toBe("HTTP 500");
    }
  } finally {
    await srv.stop(true);
  }
});

test("never smuggles a path separator into the problem name", () => {
  // The extension derives the filename from `name` via /[\p{L}]+|[0-9]+/gu and
  // joins the matches with "_", so a "/" would silently become "_" rather than
  // a subfolder — and it overwrites any srcPath we send. Per-contest folders
  // are therefore impossible over this protocol; don't let a future edit try,
  // because the result is a mangled filename, not a directory.
  const p = buildCompanionProblem(
    {
      contestId: 1234,
      index: "A",
      title: "A. Watermelon",
      contestName: "Round 900 (Div. 2)",
      samples: [],
    },
    "z",
  );
  expect(p.name).not.toInclude("/");
  expect(p.name).not.toInclude("\\");
  // The contest belongs in `group` (metadata the extension shows), never in a
  // name that becomes a filename.
  expect(p.group).toBe("Codeforces - Round 900 (Div. 2)");
});

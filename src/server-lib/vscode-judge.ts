// Push the open problem into a VSCode "Codeforces Judge" extension
// (codewithsathya.codeforces-pro, and CPH which speaks the same protocol).
//
// The VSCode side runs a plain HTTP listener on localhost that implements the
// Competitive Companion protocol: a POST whose body is the problem JSON — and
// which does NOT carry the `cph-submit` header — is parsed as "new problem",
// written to <vscode-workspace>/CF/<name>.<ext>, and opened in the editor.
// That is the exact path the browser extension uses, so cfapp needs no
// extension-side change: we just speak the same wire format.
//
// Two consequences worth knowing:
//   * The destination is entirely the extension's business. It overwrites any
//     `srcPath` we send (`e.srcPath = join(workspaceRoot, "CF", name)` in
//     Codeforces Pro), and it flattens the `name` we send through
//     /[\p{L}]+|[0-9]+/gu before using it as a filename — so a "/" in the name
//     becomes "_" rather than a subfolder. There is NO way to request a
//     per-contest folder over this protocol; that is an extension setting.
//     Different extensions choose differently (CPH uses the source file's own
//     directory), so the UI must not promise any specific path.
//   * The extension answers as soon as it has *received* the payload — it
//     kicks off file creation without awaiting it. A 2xx therefore means
//     "delivered to VSCode", not "file written", and the UI says exactly that.

/** The port the extension binds by default (shared with CPH). */
export const DEFAULT_JUDGE_PORT = 27121;

const DEFAULT_TIME_MS = 1000;
const DEFAULT_MEMORY_MB = 256;
/** Codeforces gym contests live in a separate id range with a separate URL shape. */
const GYM_ID_FLOOR = 100000;

export interface JudgeImportInput {
  contestId: number;
  index: string;
  /** Statement title as rendered ("C. Anagram"). Falls back to "<index>. <name>". */
  title?: string;
  name?: string;
  contestName?: string;
  /** Raw Codeforces strings, e.g. "2 seconds" / "256 megabytes". */
  timeLimit?: string;
  memoryLimit?: string;
  samples?: { input: string; output: string }[];
  interactive?: boolean;
}

export interface CompanionProblem {
  name: string;
  group: string;
  url: string;
  interactive: boolean;
  memoryLimit: number; // MB
  timeLimit: number; // ms
  tests: { input: string; output: string }[];
  testType: "single";
  input: { type: "stdin" };
  output: { type: "stdout" };
  languages: { java: { mainClass: string; taskClass: string } };
  batch: { id: string; size: number };
}

/** Clamp a stored/posted port to a usable one, falling back to the default. */
export function normalizeJudgePort(value: unknown): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : DEFAULT_JUDGE_PORT;
}

/**
 * "2 seconds" → 2000, "1 second" → 1000, "500 ms" → 500.
 * Codeforces always writes seconds; the millisecond spelling only turns up on
 * mirrors, so it is handled but not assumed. Unparseable → 1000 ms.
 */
export function parseTimeLimitMs(raw: string | undefined): number {
  const m = /([0-9]+(?:\.[0-9]+)?)\s*([a-z]*)/i.exec((raw ?? "").trim());
  if (!m) return DEFAULT_TIME_MS;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIME_MS;
  const ms = /^m/i.test(m[2] ?? "") ? n : n * 1000;
  return Math.max(1, Math.floor(ms));
}

/** "256 megabytes" → 256. Unparseable → 256 MB. */
export function parseMemoryLimitMb(raw: string | undefined): number {
  const m = /([0-9]+(?:\.[0-9]+)?)\s*([a-z]*)/i.exec((raw ?? "").trim());
  if (!m) return DEFAULT_MEMORY_MB;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MEMORY_MB;
  const unit = m[2] ?? "";
  const mb = /^k/i.test(unit) ? n / 1024 : /^g/i.test(unit) ? n * 1024 : n;
  return Math.max(1, Math.floor(mb));
}

/**
 * The extension derives the filename from this URL (and only accepts it via
 * `new URL()`), so it must always be absolute and match one of its patterns:
 * /contest/<id>/problem/<index> or /gym/<id>/problem/<index>.
 */
export function problemUrl(contestId: number, index: string): string {
  const seg = contestId >= GYM_ID_FLOOR ? "gym" : "contest";
  return `https://codeforces.com/${seg}/${contestId}/problem/${encodeURIComponent(index)}`;
}

/** "C. Anagram" → "CAnagram". Mirrors what the extension does for Java. */
function javaTaskClass(name: string): string {
  const parts = name.match(/[\p{L}\p{N}]+/gu);
  return parts?.length ? parts.join("") : "Task";
}

export function buildCompanionProblem(input: JudgeImportInput, batchId: string): CompanionProblem {
  const index = String(input.index ?? "").trim();
  const fallback = `${index}. ${String(input.name ?? "").trim()}`.trim().replace(/\.$/, "");
  // Send the same `name` the extension's own scraper would produce, so a
  // problem imported from cfapp gets byte-identical filename treatment (and
  // honours the extension's own useShortCodeForcesName setting).
  const name = String(input.title ?? "").trim() || fallback || index || "problem";
  const contestName = String(input.contestName ?? "").trim();
  return {
    name,
    group: contestName ? `Codeforces - ${contestName}` : "Codeforces",
    url: problemUrl(input.contestId, index),
    interactive: !!input.interactive,
    memoryLimit: parseMemoryLimitMb(input.memoryLimit),
    timeLimit: parseTimeLimitMs(input.timeLimit),
    tests: (input.samples ?? []).map((s) => ({
      input: String(s?.input ?? ""),
      output: String(s?.output ?? ""),
    })),
    testType: "single",
    input: { type: "stdin" },
    output: { type: "stdout" },
    languages: { java: { mainClass: "Main", taskClass: javaTaskClass(name) } },
    batch: { id: batchId, size: 1 },
  };
}

/** Distinguishable so the UI can say "install/open the extension" vs "it errored". */
export type JudgeSendCode = "refused" | "timeout" | "http" | "network";

export type JudgeSendResult =
  | { ok: true; port: number }
  | { ok: false; code: JudgeSendCode; port: number; detail: string };

function classify(e: unknown): { code: JudgeSendCode; detail: string } {
  const err = e as { name?: string; message?: string; code?: string; cause?: { code?: string } };
  const detail = String(err?.message ?? e ?? "send failed");
  const hay = `${detail} ${err?.code ?? ""} ${err?.cause?.code ?? ""}`;
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timed?\s*out/i.test(hay)) {
    return { code: "timeout", detail };
  }
  // "Nobody is listening" is the overwhelmingly common case: VSCode closed, or
  // the extension never installed. It must not read as a generic failure.
  if (/ECONNREFUSED|ConnectionRefused|refused|Unable to connect|failed to connect/i.test(hay)) {
    return { code: "refused", detail };
  }
  return { code: "network", detail };
}

/**
 * POST the problem to the extension's Companion listener.
 * Deliberately omits the `cph-submit` header — its presence would route the
 * body into the extension's *submit* handler instead of "new problem".
 */
export async function sendToJudge(
  problem: CompanionProblem,
  port: number,
  timeoutMs = 5000,
): Promise<JudgeSendResult> {
  const p = normalizeJudgePort(port);
  try {
    const res = await fetch(`http://127.0.0.1:${p}/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(problem),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, code: "http", port: p, detail: `HTTP ${res.status}` };
    }
    // Body is the extension's judge state; we have no use for it, but it must
    // be drained so the socket is released.
    await res.text().catch(() => "");
    return { ok: true, port: p };
  } catch (e) {
    const { code, detail } = classify(e);
    return { ok: false, code, port: p, detail };
  }
}

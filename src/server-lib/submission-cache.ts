import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from "fs";
import { join } from "path";
import { configDir } from "../paths";
import { formatSourceCode } from "./code-formatter";

const SUBMISSIONS_DIR = join(configDir(), "submissions");

function safeId(v: string | number): string {
  const clean = String(v ?? "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) throw new Error("Invalid identifier");
  return clean;
}

function submissionFilePath(contestId: string | number, submissionId: string | number): string {
  return join(SUBMISSIONS_DIR, safeId(contestId), `${safeId(submissionId)}.txt`);
}

export function loadCachedSubmissionCode(
  contestId: string | number,
  submissionId: string | number
): string | null {
  try {
    const p = submissionFilePath(contestId, submissionId);
    if (existsSync(p)) {
      return readFileSync(p, "utf-8");
    }
  } catch {}
  return null;
}

export function saveCachedSubmissionCode(
  contestId: string | number,
  submissionId: string | number,
  code: string,
  langName?: string
): string {
  try {
    const dir = join(SUBMISSIONS_DIR, safeId(contestId));
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const formatted = formatSourceCode(code, langName);
    writeFileSync(submissionFilePath(contestId, submissionId), formatted, "utf-8");
    return formatted;
  } catch (e: any) {
    console.error(`[cfapp] failed to save submission code: ${e.message}`);
    return code;
  }
}

export function deleteCachedSubmissionCode(
  contestId: string | number,
  submissionId: string | number
): void {
  try {
    const p = submissionFilePath(contestId, submissionId);
    if (existsSync(p)) {
      unlinkSync(p);
    }
  } catch {}
}

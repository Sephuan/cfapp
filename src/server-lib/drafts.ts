import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { configDir } from "../paths";

const DRAFT_DIR = join(configDir(), "drafts");

function safeId(v: string): string {
  const clean = String(v ?? "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) throw new Error("Invalid draft identifier");
  return clean;
}

function draftPath(contestId: string, index: string, lang?: string | number): string {
  const suffix = lang !== undefined && lang !== null && String(lang).trim() !== ""
    ? `_${safeId(String(lang))}`
    : "";
  return join(DRAFT_DIR, `${safeId(contestId)}${safeId(index)}${suffix}.txt`);
}

export function loadDraft(contestId: string, index: string, lang?: string | number): string {
  try {
    if (lang !== undefined && lang !== null && String(lang).trim() !== "") {
      const pLang = draftPath(contestId, index, lang);
      if (existsSync(pLang)) return readFileSync(pLang, "utf-8");
      // Fallback to legacy draft only if default C++ (89) or legacy exists and no lang specified
      const pLegacy = draftPath(contestId, index);
      if (String(lang) === "89" && existsSync(pLegacy)) {
        return readFileSync(pLegacy, "utf-8");
      }
      return "";
    }
    const p = draftPath(contestId, index);
    if (existsSync(p)) return readFileSync(p, "utf-8");
  } catch {}
  return "";
}

export function saveDraft(contestId: string, index: string, code: string, lang?: string | number): void {
  try {
    if (!existsSync(DRAFT_DIR)) mkdirSync(DRAFT_DIR, { recursive: true });
    writeFileSync(draftPath(contestId, index, lang), code);
  } catch (e: any) {
    throw new Error(`Failed to save draft: ${e.message}`);
  }
}


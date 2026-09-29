import { spawnSync } from "child_process";

export function decodeEntities(encoded: string): string {
  return encoded
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\u200B/g, "");
}

export function repairGluedCode(raw: string): string {
  let s = raw;
  const lineCount = (s.match(/\n/g) || []).length;
  const directiveCount = (s.match(/#(?:include|define|pragma|ifdef|ifndef|endif)/g) || []).length;

  // Detect code collapsed into 1 or very few lines
  if (lineCount < 5 && (directiveCount >= 2 || (s.length > 150 && s.includes(";")))) {
    // Separate preprocessor directives
    s = s.replace(/(\S)\s*(#(?:include|define|pragma|ifdef|ifndef|endif|if|else)\b)/g, "$1\n$2");
    s = s.replace(/(#include\s*[<"][^>"]+[>"])\s*([A-Za-z0-9_])/g, "$1\n$2");
    // Separate statements after semicolons
    s = s.replace(/;(?=[A-Za-z0-9_#])/g, ";\n");
    // Separate braces
    s = s.replace(/\{(?=[A-Za-z0-9_#])/g, "{\n");
    s = s.replace(/\}(?=[A-Za-z0-9_#])/g, "}\n");
  }
  return s;
}

export function normalizeCode(rawCode: string): string {
  let code = decodeEntities(rawCode);
  code = repairGluedCode(code);
  // Normalize line breaks
  code = code.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Trim trailing spaces per line
  const lines = code.split("\n").map((l) => l.trimEnd());
  // Collapse multiple empty lines (max 2 consecutive empty lines)
  const cleanedLines: string[] = [];
  let consecutiveEmpty = 0;
  for (const line of lines) {
    if (line.trim() === "") {
      consecutiveEmpty++;
      if (consecutiveEmpty <= 2) cleanedLines.push("");
    } else {
      consecutiveEmpty = 0;
      cleanedLines.push(line);
    }
  }
  return cleanedLines.join("\n").trim() + "\n";
}

export function formatSourceCode(rawCode: string, langName?: string): string {
  const normalized = normalizeCode(rawCode);
  const l = (langName || "").toLowerCase();
  const isClangCompatible =
    l.includes("c++") ||
    l.includes("g++") ||
    l.includes("clang") ||
    l.includes("c#") ||
    l.includes("java") ||
    l.includes("javascript") ||
    l.includes("typescript") ||
    l === "c";

  if (isClangCompatible) {
    try {
      const res = spawnSync(
        "clang-format",
        ["-style={BasedOnStyle: LLVM, IndentWidth: 4, ColumnLimit: 120}"],
        { input: normalized, encoding: "utf-8", timeout: 3000 }
      );
      if (res.status === 0 && res.stdout && res.stdout.trim().length > 0) {
        return res.stdout;
      }
    } catch {}
  }

  return normalized;
}

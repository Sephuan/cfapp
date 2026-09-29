import { describe, expect, test } from "bun:test";
import { decodeEntities, normalizeCode, formatSourceCode } from "./code-formatter";
import { loadCachedSubmissionCode, saveCachedSubmissionCode } from "./submission-cache";

describe("code-formatter", () => {
  test("decodeEntities decodes HTML entities", () => {
    expect(decodeEntities("&lt;vector&gt; &amp;&amp; a &gt; b &#39;c&#39;")).toBe(
      "<vector> && a > b 'c'"
    );
  });

  test("normalizeCode normalizes line breaks and trims trailing spaces", () => {
    const raw = "int a = 1;   \r\n\r\n\r\n\r\nint b = 2;  \r\n";
    const res = normalizeCode(raw);
    expect(res).toBe("int a = 1;\n\n\nint b = 2;\n");
  });

  test("formatSourceCode formats C++ code cleanly", () => {
    const raw = "int main(){int x=1;return x;}";
    const res = formatSourceCode(raw, "GNU C++20");
    expect(res).toContain("int main()");
    expect(res).toContain("return x;");
  });
});

describe("submission-cache", () => {
  test("saves and loads cached submission code", () => {
    const code = "int main() { return 0; }";
    const saved = saveCachedSubmissionCode("99999", "888888", code, "C++");
    expect(saved).toContain("int main()");

    const loaded = loadCachedSubmissionCode("99999", "888888");
    expect(loaded).toBe(saved);
  });
});

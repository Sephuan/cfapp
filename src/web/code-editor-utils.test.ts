import { describe, it, expect } from "bun:test";
import {
  getWordAtCaret,
  extractFileIdentifiers,
  getAutocompleteSuggestions,
  handleBracketInsert,
  handleBackspace,
  getIndentForNewLine,
  handleIndentLine,
  handleToggleComment,
  CP_TEMPLATES,
  getDefaultTemplate,
  findBracketMatch,
  handleDuplicateLine,
  handleMoveLine,
  findAllMatches,
} from "./code-editor-utils";

describe("code editor utils", () => {

  it("extracts word at caret", () => {
    const code = "int myVar = 42;";
    expect(getWordAtCaret(code, 6).word).toBe("my");
    expect(getWordAtCaret(code, 9).word).toBe("myVar");
    expect(getWordAtCaret(code, 3).word).toBe("int");
    expect(getWordAtCaret(code, 12).word).toBe("");
  });

  it("extracts file identifiers", () => {
    const code = `
      int solveCase(vector<int>& arr) {
        long long maxPrefixSum = 0;
        return maxPrefixSum;
      }
    `;
    const idents = extractFileIdentifiers(code);
    expect(idents).toContain("solveCase");
    expect(idents).toContain("vector");
    expect(idents).toContain("arr");
    expect(idents).toContain("maxPrefixSum");
  });

  it("provides autocomplete suggestions for CP keywords and file identifiers", () => {
    const code = "int myCustomCounter = 0;\n";
    const suggestions = getAutocompleteSuggestions("myC", code, "cpp");
    expect(suggestions.some((s) => s.label === "myCustomCounter")).toBe(true);

    const vecSuggestions = getAutocompleteSuggestions("vec", code, "cpp");
    expect(vecSuggestions.some((s) => s.label === "vector")).toBe(true);

    // CP Algorithm snippets
    const dsuSuggestions = getAutocompleteSuggestions("dsu", code, "cpp");
    expect(dsuSuggestions.some((s) => s.label === "dsu")).toBe(true);

    const fenwickSuggestions = getAutocompleteSuggestions("fen", code, "cpp");
    expect(fenwickSuggestions.some((s) => s.label === "fenwick")).toBe(true);

    const qpowSuggestions = getAutocompleteSuggestions("qpow", code, "cpp");
    expect(qpowSuggestions.some((s) => s.label === "qpow")).toBe(true);
  });


  it("auto-pairs brackets and quotes", () => {
    // Normal insert of (
    const res1 = handleBracketInsert("(", "int a = ", 8, 8);
    expect(res1).not.toBeNull();
    expect(res1?.text).toBe("int a = ()");
    expect(res1?.newSel).toBe(9);

    // Wrapping selection
    const res2 = handleBracketInsert("(", "int a = 123;", 8, 11);
    expect(res2?.text).toBe("int a = (123);");
    expect(res2?.newSel).toBe(12);

    // Skip over closing bracket if typed
    const res3 = handleBracketInsert(")", "int a = ();", 9, 9);
    expect(res3?.text).toBe("int a = ();");
    expect(res3?.newSel).toBe(10);
  });

  it("handles smart backspace between empty brackets", () => {
    const res = handleBackspace("foo()", 4, 4);
    expect(res?.text).toBe("foo");
    expect(res?.newSel).toBe(3);

    const nonPair = handleBackspace("foo(bar)", 5, 5);
    expect(nonPair).toBeNull();
  });

  it("handles smart indentation on Enter", () => {
    // Basic indent inheritance
    const code1 = "    int a = 1;";
    const res1 = getIndentForNewLine(code1, code1.length);
    expect(res1.nextText).toBe("    int a = 1;\n    ");

    // Extra indent after {
    const code2 = "    for (int i = 0; i < n; i++) {";
    const res2 = getIndentForNewLine(code2, code2.length);
    expect(res2.nextText).toBe("    for (int i = 0; i < n; i++) {\n        ");

    // Expand between { and }
    const code3 = "    if (ok) {}";
    const res3 = getIndentForNewLine(code3, 13); // between { and }
    expect(res3.nextText).toBe("    if (ok) {\n        \n    }");
    expect(res3.newCaret).toBe(22); // caret on the middle line
  });

  it("handles multi-line Tab indent and Shift+Tab dedent", () => {
    const code = "int a = 1;\nint b = 2;";
    // Indent both lines
    const ind = handleIndentLine(code, 0, code.length, false);
    expect(ind.text).toBe("    int a = 1;\n    int b = 2;");

    // Dedent both lines
    const ded = handleIndentLine(ind.text, 0, ind.text.length, true);
    expect(ded.text).toBe("int a = 1;\nint b = 2;");
  });

  it("toggles comments with Ctrl+/", () => {
    const code = "int a = 1;\nint b = 2;";
    // Comment
    const com = handleToggleComment(code, 0, code.length, "cpp");
    expect(com.text).toBe("// int a = 1;\n// int b = 2;");

    // Uncomment
    const uncom = handleToggleComment(com.text, 0, com.text.length, "cpp");
    expect(uncom.text).toBe("int a = 1;\nint b = 2;");

    // Python comment style
    const py = handleToggleComment("x = 10", 0, 6, "python");
    expect(py.text).toBe("# x = 10");
  });

  it("provides boilerplate CP templates for common languages", () => {
    expect(CP_TEMPLATES.cpp?.length).toBeGreaterThan(0);
    expect(CP_TEMPLATES.python?.length).toBeGreaterThan(0);
    expect(CP_TEMPLATES.rust?.length).toBeGreaterThan(0);
    expect(CP_TEMPLATES.java?.length).toBeGreaterThan(0);

    const cppTpl = getDefaultTemplate("cpp");
    expect(cppTpl).toContain("#include <bits/stdc++.h>");
    expect(cppTpl).toContain("ios::sync_with_stdio(false)");

    const pyTpl = getDefaultTemplate("python");
    expect(pyTpl).toContain("import sys");
    expect(pyTpl).toContain("sys.stdin.readline");

    const rustTpl = getDefaultTemplate("rust");
    expect(rustTpl).toContain("std::io");

    const fallback = getDefaultTemplate("unknown_lang");
    expect(fallback).toContain("#include <bits/stdc++.h>");
  });

  it("finds matching bracket pairs forward and backward", () => {
    const code = "int main() {\n    if (x > 0) {\n        solve();\n    }\n}";
    // Position of first '{'
    const openBracePos = code.indexOf("{");
    const matchForward = findBracketMatch(code, openBracePos + 1);
    expect(matchForward).not.toBeNull();
    expect(matchForward?.char).toBe("{");
    expect(matchForward?.direction).toBe("forward");
    expect(code[matchForward!.matchedPos]).toBe("}");

    // Position of last '}'
    const closeBracePos = code.lastIndexOf("}");
    const matchBackward = findBracketMatch(code, closeBracePos + 1);
    expect(matchBackward).not.toBeNull();
    expect(matchBackward?.char).toBe("}");
    expect(matchBackward?.direction).toBe("backward");
    expect(matchBackward?.matchedPos).toBe(openBracePos);

    // Unmatched bracket
    const brokenCode = "int a = (1 + 2;";
    const brokenMatch = findBracketMatch(brokenCode, brokenCode.indexOf("(") + 1);
    expect(brokenMatch).toBeNull();
  });

  it("duplicates single line and selection", () => {
    const code = "int a = 1;\nint b = 2;\nint c = 3;";
    // Duplicate second line (int b = 2;)
    const pos = code.indexOf("int b = 2;");
    const dupLine = handleDuplicateLine(code, pos, pos);
    expect(dupLine.text).toBe("int a = 1;\nint b = 2;\nint b = 2;\nint c = 3;");

    // Duplicate selection
    const selCode = "foo(bar)";
    const dupSel = handleDuplicateLine(selCode, 4, 7); // "bar"
    expect(dupSel.text).toBe("foo(barbar)");
  });

  it("moves line up and down", () => {
    const code = "line1\nline2\nline3";
    // Move line2 up
    const posLine2 = code.indexOf("line2");
    const moveUp = handleMoveLine(code, posLine2, posLine2, "up");
    expect(moveUp).not.toBeNull();
    expect(moveUp?.text).toBe("line2\nline1\nline3");

    // Move line2 down
    const moveDown = handleMoveLine(code, posLine2, posLine2, "down");
    expect(moveDown).not.toBeNull();
    expect(moveDown?.text).toBe("line1\nline3\nline2");

    // Moving top line up returns null
    expect(handleMoveLine(code, 0, 0, "up")).toBeNull();

    // Moving bottom line down returns null
    const posLine3 = code.indexOf("line3");
    expect(handleMoveLine(code, posLine3, posLine3, "down")).toBeNull();
  });

  it("finds all search matches with line/col reporting", () => {
    const text = "int count = 0;\nfor (int i = 0; i < count; i++) count++;";
    const matches = findAllMatches(text, "count");
    expect(matches.length).toBe(3);
    expect(matches[0]!.line).toBe(1);
    expect(matches[0]!.col).toBe(5);
    expect(matches[1]!.line).toBe(2);
    expect(matches[2]!.line).toBe(2);

    // Case insensitive
    const upperMatches = findAllMatches("ABC abc Abc", "abc", false);
    expect(upperMatches.length).toBe(3);

    // Case sensitive
    const caseMatches = findAllMatches("ABC abc Abc", "abc", true);
    expect(caseMatches.length).toBe(1);
  });
});



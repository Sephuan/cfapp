// Code Editor utility helpers for Competitive Programming:
// Bracket pairing, smart indentation on Enter, and CP autocomplete.

export interface CompletionItem {
  label: string;
  insertText: string;
  type: "snippet" | "keyword" | "type" | "identifier";
  detail?: string;
}

const BRACKET_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
};

const CLOSING_BRACKETS = new Set([")", "]", "}", '"', "'", "`"]);

// Common Competitive Programming snippets & keywords by language
export const CP_SNIPPETS: Record<string, CompletionItem[]> = {
  cpp: [
    { label: "vector", insertText: "vector<int> ", type: "type", detail: "std::vector<int>" },
    { label: "vector2d", insertText: "vector<vector<int>> ", type: "type", detail: "2D vector" },
    { label: "pair", insertText: "pair<int, int> ", type: "type", detail: "std::pair<int, int>" },
    { label: "map", insertText: "map<int, int> ", type: "type", detail: "std::map" },
    { label: "unordered_map", insertText: "unordered_map<int, int> ", type: "type", detail: "hash map" },
    { label: "set", insertText: "set<int> ", type: "type", detail: "std::set" },
    { label: "unordered_set", insertText: "unordered_set<int> ", type: "type", detail: "hash set" },
    { label: "priority_queue", insertText: "priority_queue<int> ", type: "type", detail: "max-heap" },
    { label: "min_heap", insertText: "priority_queue<int, vector<int>, greater<int>> ", type: "type", detail: "min-heap" },
    { label: "sort", insertText: "sort(v.begin(), v.end());", type: "snippet", detail: "sort range" },
    { label: "reverse", insertText: "reverse(v.begin(), v.end());", type: "snippet", detail: "reverse range" },
    { label: "lower_bound", insertText: "lower_bound(v.begin(), v.end(), x)", type: "snippet", detail: "binary search >=" },
    { label: "upper_bound", insertText: "upper_bound(v.begin(), v.end(), x)", type: "snippet", detail: "binary search >" },
    { label: "cin", insertText: "cin >> ", type: "snippet", detail: "standard input" },
    { label: "cout", insertText: "cout << ", type: "snippet", detail: "standard output" },
    { label: "endl", insertText: "'\\n'", type: "snippet", detail: "fast newline" },
    { label: "fast_io", insertText: "ios::sync_with_stdio(false);\ncin.tie(nullptr);\n", type: "snippet", detail: "Fast I/O" },
    { label: "fori", insertText: "for (int i = 0; i < n; i++) {\n    \n}", type: "snippet", detail: "0..n loop" },
    { label: "forj", insertText: "for (int j = 0; j < m; j++) {\n    \n}", type: "snippet", detail: "0..m loop" },
    { label: "for_range", insertText: "for (int i = l; i <= r; i++) {\n    \n}", type: "snippet", detail: "l..r loop" },
    { label: "push_back", insertText: "push_back(", type: "snippet", detail: "vector.push_back" },
    { label: "emplace_back", insertText: "emplace_back(", type: "snippet", detail: "vector.emplace_back" },
    { label: "long long", insertText: "long long ", type: "type", detail: "64-bit int" },
    { label: "memset", insertText: "memset(a, 0, sizeof(a));", type: "snippet", detail: "fill buffer" },
    { label: "constexpr", insertText: "constexpr ", type: "keyword", detail: "compile-time constant" },
    { label: "return", insertText: "return ", type: "keyword", detail: "return statement" },
    { label: "struct", insertText: "struct ", type: "keyword", detail: "struct definition" },
    { label: "template", insertText: "template<typename T> ", type: "keyword", detail: "template definition" },
    { label: "auto", insertText: "auto ", type: "keyword", detail: "type deduction" },
    { label: "all", insertText: "v.begin(), v.end()", type: "snippet", detail: "all(v)" },
    { label: "max", insertText: "max(", type: "snippet", detail: "std::max" },
    { label: "min", insertText: "min(", type: "snippet", detail: "std::min" },
    { label: "gcd", insertText: "std::gcd(", type: "snippet", detail: "greatest common divisor" },
    { label: "MOD", insertText: "const int MOD = 1e9 + 7;\n", type: "snippet", detail: "10^9 + 7" },
    { label: "INF", insertText: "const long long INF = 1e18;\n", type: "snippet", detail: "10^18 infinity" },
    { label: "dsu", insertText: "struct DSU {\n    vector<int> p, r;\n    DSU(int n) : p(n), r(n, 0) { iota(p.begin(), p.end(), 0); }\n    int find(int x) { return p[x] == x ? x : p[x] = find(p[x]); }\n    bool unite(int x, int y) {\n        x = find(x); y = find(y);\n        if (x == y) return false;\n        if (r[x] < r[y]) swap(x, y);\n        p[y] = x;\n        if (r[x] == r[y]) r[x]++;\n        return true;\n    }\n    bool same(int x, int y) { return find(x) == find(y); }\n};\n", type: "snippet", detail: "Disjoint Set Union" },
    { label: "fenwick", insertText: "template<typename T = long long>\nstruct Fenwick {\n    int n;\n    vector<T> tree;\n    Fenwick(int n) : n(n), tree(n + 1, 0) {}\n    void add(int i, T delta) { for (; i <= n; i += i & -i) tree[i] += delta; }\n    T query(int i) { T sum = 0; for (; i > 0; i -= i & -i) sum += tree[i]; return sum; }\n    T query(int l, int r) { return query(r) - query(l - 1); }\n};\n", type: "snippet", detail: "Binary Indexed Tree" },
    { label: "qpow", insertText: "long long qpow(long long a, long long b, long long m = 1e9 + 7) {\n    long long res = 1;\n    a %= m;\n    while (b > 0) {\n        if (b & 1) res = (__int128)res * a % m;\n        a = (__int128)a * a % m;\n        b >>= 1;\n    }\n    return res;\n}\n", type: "snippet", detail: "Fast Exponentiation" },
    { label: "modinv", insertText: "long long modinv(long long a, long long m = 1e9 + 7) {\n    return qpow(a, m - 2, m);\n}\n", type: "snippet", detail: "Modular Inverse" },
    { label: "sieve", insertText: "vector<int> primes;\nvector<bool> is_prime(N, true);\nis_prime[0] = is_prime[1] = false;\nfor (int i = 2; i < N; i++) {\n    if (is_prime[i]) primes.push_back(i);\n    for (int p : primes) {\n        if (i * p >= N) break;\n        is_prime[i * p] = false;\n        if (i % p == 0) break;\n    }\n}\n", type: "snippet", detail: "Linear Euler Sieve" },
    { label: "dijkstra", insertText: "vector<long long> dist(n + 1, 1e18);\npriority_queue<pair<long long, int>, vector<pair<long long, int>>, greater<>> pq;\ndist[s] = 0;\npq.emplace(0, s);\nwhile (!pq.empty()) {\n    auto [d, u] = pq.top(); pq.pop();\n    if (d > dist[u]) continue;\n    for (auto& [v, w] : adj[u]) {\n        if (dist[u] + w < dist[v]) {\n            dist[v] = dist[u] + w;\n            pq.emplace(dist[v], v);\n        }\n    }\n}\n", type: "snippet", detail: "Dijkstra Algorithm" },
    { label: "binsearch", insertText: "int l = 0, r = n - 1, ans = -1;\nwhile (l <= r) {\n    int mid = l + (r - l) / 2;\n    if (check(mid)) {\n        ans = mid;\n        r = mid - 1;\n    } else {\n        l = mid + 1;\n    }\n}\n", type: "snippet", detail: "Binary Search Template" },
    { label: "coord_compress", insertText: "vector<int> vals = a;\nsort(vals.begin(), vals.end());\nvals.erase(unique(vals.begin(), vals.end()), vals.end());\nauto get_id = [&](int x) { return lower_bound(vals.begin(), vals.end(), x) - vals.begin(); };\n", type: "snippet", detail: "Coordinate Compression" },
  ],

  python: [
    { label: "def", insertText: "def ", type: "keyword", detail: "function" },
    { label: "return", insertText: "return ", type: "keyword", detail: "return statement" },
    { label: "import", insertText: "import ", type: "keyword", detail: "import module" },
    { label: "from", insertText: "from ", type: "keyword", detail: "from package" },
    { label: "for", insertText: "for i in range(n):\n    ", type: "snippet", detail: "for loop" },
    { label: "fast_input", insertText: "import sys\ninput = sys.stdin.readline\n", type: "snippet", detail: "Fast stdin" },
    { label: "read_ints", insertText: "list(map(int, input().split()))", type: "snippet", detail: "read int list" },
    { label: "read_int", insertText: "int(input())", type: "snippet", detail: "read single int" },
    { label: "defaultdict", insertText: "from collections import defaultdict\n", type: "snippet", detail: "defaultdict" },
    { label: "Counter", insertText: "from collections import Counter\n", type: "snippet", detail: "Counter" },
    { label: "deque", insertText: "from collections import deque\n", type: "snippet", detail: "deque" },
    { label: "print", insertText: "print(", type: "snippet", detail: "print output" },
    { label: "range", insertText: "range(", type: "snippet", detail: "range generator" },
    { label: "len", insertText: "len(", type: "snippet", detail: "length" },
    { label: "dsu", insertText: "class DSU:\n    def __init__(self, n):\n        self.p = list(range(n))\n        self.r = [0] * n\n    def find(self, x):\n        if self.p[x] != x:\n            self.p[x] = self.find(self.p[x])\n        return self.p[x]\n    def union(self, x, y):\n        x, y = self.find(x), self.find(y)\n        if x == y: return False\n        if self.r[x] < self.r[y]: x, y = y, x\n        self.p[y] = x\n        if self.r[x] == self.r[y]: self.r[x] += 1\n        return True\n", type: "snippet", detail: "Disjoint Set Union" },
    { label: "qpow", insertText: "pow(a, b, MOD)", type: "snippet", detail: "pow(a, b, mod)" },
    { label: "modinv", insertText: "pow(a, -1, MOD)", type: "snippet", detail: "pow(a, -1, mod)" },
    { label: "gcd", insertText: "import math\nmath.gcd(", type: "snippet", detail: "math.gcd" },
    { label: "sieve", insertText: "is_prime = [True] * N\nis_prime[0] = is_prime[1] = False\nprimes = []\nfor i in range(2, N):\n    if is_prime[i]:\n        primes.append(i)\n    for p in primes:\n        if i * p >= N: break\n        is_prime[i * p] = False\n        if i % p == 0: break\n", type: "snippet", detail: "Euler Prime Sieve" },
  ],

  rust: [
    { label: "fn", insertText: "fn ", type: "keyword", detail: "function" },
    { label: "let", insertText: "let ", type: "keyword", detail: "variable" },
    { label: "mut", insertText: "mut ", type: "keyword", detail: "mutable" },
    { label: "Vec", insertText: "Vec::new()", type: "type", detail: "dynamic vector" },
    { label: "println", insertText: "println!(\"{}\", );", type: "snippet", detail: "print line" },
    { label: "return", insertText: "return ", type: "keyword", detail: "return" },
    { label: "match", insertText: "match ", type: "keyword", detail: "pattern match" },
  ],
  java: [
    { label: "public", insertText: "public ", type: "keyword", detail: "visibility" },
    { label: "static", insertText: "static ", type: "keyword", detail: "static member" },
    { label: "void", insertText: "void ", type: "keyword", detail: "void return" },
    { label: "Scanner", insertText: "Scanner sc = new Scanner(System.in);", type: "snippet", detail: "standard scanner" },
    { label: "System.out.println", insertText: "System.out.println(", type: "snippet", detail: "stdout print" },
    { label: "ArrayList", insertText: "ArrayList<Integer> ", type: "type", detail: "ArrayList" },
    { label: "HashMap", insertText: "HashMap<Integer, Integer> ", type: "type", detail: "HashMap" },
    { label: "Arrays.sort", insertText: "Arrays.sort(", type: "snippet", detail: "sort array" },
  ],
};

export interface CodeTemplate {
  id: string;
  name: string;
  langKey: string;
  description: string;
  code: string;
}

export const CP_TEMPLATES: Record<string, CodeTemplate[]> = {
  cpp: [
    {
      id: "cpp-multi",
      name: "C++ Fast I/O (多用例 while(t--))",
      langKey: "cpp",
      description: "标准快速 I/O 与多测试用例循环模板",
      code: `#include <bits/stdc++.h>
using namespace std;

using ll = long long;

void solve() {
    
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int t = 1;
    cin >> t;
    while (t--) {
        solve();
    }
    return 0;
}
`,
    },
    {
      id: "cpp-single",
      name: "C++ Fast I/O (单用例)",
      langKey: "cpp",
      description: "快速 I/O 单用例基础模板",
      code: `#include <bits/stdc++.h>
using namespace std;

using ll = long long;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    
    return 0;
}
`,
    },
  ],
  python: [
    {
      id: "py-multi",
      name: "Python 快速 I/O (多用例)",
      langKey: "python",
      description: "sys.stdin.readline 与多用例循环",
      code: `import sys

def solve():
    pass

def main():
    input = sys.stdin.readline
    try:
        line = input().strip()
        if not line:
            return
        t = int(line)
    except Exception:
        return

    for _ in range(t):
        solve()

if __name__ == "__main__":
    main()
`,
    },
    {
      id: "py-single",
      name: "Python 快速 I/O (单用例)",
      langKey: "python",
      description: "sys.stdin.readline 单用例模板",
      code: `import sys

def main():
    input = sys.stdin.readline
    

if __name__ == "__main__":
    main()
`,
    },
  ],
  rust: [
    {
      id: "rust-basic",
      name: "Rust 竞赛模板 (Fast Tokenizer)",
      langKey: "rust",
      description: "全量读取与空格分割 Tokenizer",
      code: `use std::io::{self, Read};

fn solve() {
    
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    let mut tokens = input.split_whitespace();

    let t: usize = tokens.next().unwrap_or("1").parse().unwrap_or(1);
    for _ in 0..t {
        solve();
    }
}
`,
    },
  ],
  java: [
    {
      id: "java-fastreader",
      name: "Java FastReader 模板",
      langKey: "java",
      description: "BufferedReader + StringTokenizer + PrintWriter",
      code: `import java.io.*;
import java.util.*;

public class Main {
    static class FastReader {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        StringTokenizer st;
        String next() {
            while (st == null || !st.hasMoreElements()) {
                try {
                    String line = br.readLine();
                    if (line == null) return null;
                    st = new StringTokenizer(line);
                } catch (IOException e) {
                    return null;
                }
            }
            return st.nextToken();
        }
        int nextInt() { return Integer.parseInt(next()); }
        long nextLong() { return Long.parseLong(next()); }
    }

    public static void main(String[] args) {
        FastReader in = new FastReader();
        PrintWriter out = new PrintWriter(new BufferedOutputStream(System.out));

        int t = 1;
        String first = in.next();
        if (first != null) {
            t = Integer.parseInt(first);
        }
        while (t-- > 0) {
            solve(in, out);
        }
        out.flush();
    }

    static void solve(FastReader in, PrintWriter out) {
        
    }
}
`,
    },
  ],
};

export function getDefaultTemplate(langKey: string): string {
  const list = CP_TEMPLATES[langKey];
  if (list && list.length > 0) {
    return list[0]!.code;
  }
  return CP_TEMPLATES.cpp![0]!.code;
}


/** Finds the identifier preceding the caret (e.g. `pri` in `foo(pri|)`). */
export function getWordAtCaret(text: string, caretPos: number): { word: string; start: number; end: number } {
  let start = caretPos;
  while (start > 0 && /[a-zA-Z0-9_]/.test(text[start - 1]!)) {
    start--;
  }
  let end = caretPos;
  while (end < text.length && /[a-zA-Z0-9_]/.test(text[end]!)) {
    end++;
  }
  return {
    word: text.slice(start, caretPos),
    start,
    end,
  };
}

/** Extracts all unique identifier tokens (>= 3 chars) defined in the code buffer. */
export function extractFileIdentifiers(code: string): string[] {
  const matches = code.match(/\b[a-zA-Z_][a-zA-Z0-9_]{2,}\b/g) || [];
  const set = new Set<string>();
  for (const m of matches) {
    set.add(m);
  }
  return Array.from(set);
}

/** Returns matching autocomplete items given the current prefix and language. */
export function getAutocompleteSuggestions(
  prefix: string,
  fullCode: string,
  langKey: string,
  limit = 8,
): CompletionItem[] {
  const clean = prefix.trim();
  if (!clean || clean.length < 1) return [];

  const lower = clean.toLowerCase();
  const pool = CP_SNIPPETS[langKey] || CP_SNIPPETS.cpp || [];
  const results: CompletionItem[] = [];
  const seenLabels = new Set<string>();

  // 1. Language snippets / keywords
  for (const item of pool) {
    const matchesPrefix = item.label.toLowerCase().startsWith(lower);
    const isSnippetExpansion = item.type === "snippet" && item.insertText.trim() !== item.label.trim();
    if (matchesPrefix && (item.label.toLowerCase() !== lower || isSnippetExpansion)) {
      results.push(item);
      seenLabels.add(item.label);
    }
  }


  // 2. Identifiers from user's current code
  const fileIdents = extractFileIdentifiers(fullCode);
  for (const ident of fileIdents) {
    if (ident.toLowerCase().startsWith(lower) && ident !== clean && !seenLabels.has(ident)) {
      results.push({
        label: ident,
        insertText: ident,
        type: "identifier",
        detail: "in file",
      });
      seenLabels.add(ident);
    }
  }

  // Sort: shorter labels first, then alphabetical
  results.sort((a, b) => {
    const lenDiff = a.label.length - b.label.length;
    if (lenDiff !== 0) return lenDiff;
    return a.label.localeCompare(b.label);
  });

  return results.slice(0, limit);
}

/** Handles bracket auto-pairing and selection wrapping. */
export function handleBracketInsert(
  char: string,
  text: string,
  selStart: number,
  selEnd: number,
): { text: string; newSel: number } | null {
  const closingPair = BRACKET_PAIRS[char];

  // If text is selected, wrap it
  if (selStart !== selEnd && closingPair) {
    const selected = text.slice(selStart, selEnd);
    const next = text.slice(0, selStart) + char + selected + closingPair + text.slice(selEnd);
    return { text: next, newSel: selEnd + 1 };
  }

  // If typing a closing bracket and the next character is already that closing bracket: skip over it
  if (CLOSING_BRACKETS.has(char) && selStart === selEnd && text[selStart] === char) {
    return { text, newSel: selStart + 1 };
  }

  // Auto-pair insertion
  if (closingPair && selStart === selEnd) {
    const next = text.slice(0, selStart) + char + closingPair + text.slice(selStart);
    return { text: next, newSel: selStart + 1 };
  }

  return null;
}

/** Handles smart backspace deleting empty pairs like `()`, `[]`, `{}`. */
export function handleBackspace(
  text: string,
  selStart: number,
  selEnd: number,
): { text: string; newSel: number } | null {
  if (selStart !== selEnd || selStart === 0 || selStart >= text.length) {
    return null;
  }
  const prevChar = text[selStart - 1]!;
  const nextChar = text[selStart]!;

  if (BRACKET_PAIRS[prevChar] === nextChar) {
    const next = text.slice(0, selStart - 1) + text.slice(selStart + 1);
    return { text: next, newSel: selStart - 1 };
  }

  return null;
}

/** Computes smart indentation on Enter key press. */
export function getIndentForNewLine(
  text: string,
  caretPos: number,
): { nextText: string; newCaret: number } {
  // Find current line up to caret
  const lineStart = text.lastIndexOf("\n", caretPos - 1) + 1;
  const currentLine = text.slice(lineStart, caretPos);

  // Extract leading spaces/tabs
  const indentMatch = currentLine.match(/^[ \t]*/);
  const currentIndent = indentMatch ? indentMatch[0] : "";

  const trimmedBefore = currentLine.trimEnd();
  const charBefore = caretPos > 0 ? text[caretPos - 1] : "";
  const charAfter = caretPos < text.length ? text[caretPos] : "";

  // Case 1: Enter between { and } -> expand to 3 lines
  if (charBefore === "{" && charAfter === "}") {
    const innerIndent = currentIndent + "    ";
    const inserted = "\n" + innerIndent + "\n" + currentIndent;
    const nextText = text.slice(0, caretPos) + inserted + text.slice(caretPos);
    return {
      nextText,
      newCaret: caretPos + 1 + innerIndent.length,
    };
  }

  // Case 2: Line ends with { or : or ( or [ -> add 4 spaces
  let extraIndent = "";
  if (trimmedBefore.endsWith("{") || trimmedBefore.endsWith(":") || trimmedBefore.endsWith("(") || trimmedBefore.endsWith("[")) {
    extraIndent = "    ";
  }

  const nextIndent = currentIndent + extraIndent;
  const nextText = text.slice(0, caretPos) + "\n" + nextIndent + text.slice(caretPos);
  return {
    nextText,
    newCaret: caretPos + 1 + nextIndent.length,
  };
}

/** Indents or dedents current line or multi-line selection. */
export function handleIndentLine(
  text: string,
  selStart: number,
  selEnd: number,
  dedent: boolean,
): { text: string; newStart: number; newEnd: number } {
  // If single cursor without selection and not dedenting: insert 4 spaces at cursor
  if (selStart === selEnd && !dedent) {
    const next = text.slice(0, selStart) + "    " + text.slice(selEnd);
    return { text: next, newStart: selStart + 4, newEnd: selStart + 4 };
  }

  // Find line boundaries enclosing the selection
  const rangeStart = text.lastIndexOf("\n", selStart - 1) + 1;
  let rangeEnd = text.indexOf("\n", selEnd);
  if (rangeEnd === -1) rangeEnd = text.length;

  const lines = text.slice(rangeStart, rangeEnd).split("\n");
  let startOffset = 0;
  let totalDelta = 0;

  const newLines = lines.map((line, idx) => {
    if (dedent) {
      // Remove up to 4 leading spaces or 1 tab
      const match = line.match(/^(?: {1,4}|\t)/);
      if (match) {
        const removed = match[0].length;
        if (idx === 0) startOffset -= removed;
        totalDelta -= removed;
        return line.slice(removed);
      }
      return line;
    } else {
      // Indent by 4 spaces
      if (idx === 0) startOffset += 4;
      totalDelta += 4;
      return "    " + line;
    }
  });

  const nextText = text.slice(0, rangeStart) + newLines.join("\n") + text.slice(rangeEnd);
  const newStart = Math.max(rangeStart, selStart + startOffset);
  const newEnd = Math.max(newStart, selEnd + totalDelta);

  return { text: nextText, newStart, newEnd };
}

/** Toggles line comments with Ctrl+/ or Cmd+/. */
export function handleToggleComment(
  text: string,
  selStart: number,
  selEnd: number,
  langKey: string,
): { text: string; newStart: number; newEnd: number } {
  const prefix = langKey === "python" ? "# " : "// ";
  const lineStart = text.lastIndexOf("\n", selStart - 1) + 1;
  let lineEnd = text.indexOf("\n", selEnd);
  if (lineEnd === -1) lineEnd = text.length;

  const lines = text.slice(lineStart, lineEnd).split("\n");
  const allCommented = lines.every((l) => l.trim().length === 0 || l.trimStart().startsWith(prefix.trim()));

  let totalDelta = 0;
  const newLines = lines.map((line) => {
    if (allCommented) {
      // Uncomment
      const idx = line.indexOf(prefix.trim());
      if (idx !== -1) {
        const hasSpace = line[idx + prefix.trim().length] === " ";
        const deleteLen = prefix.trim().length + (hasSpace ? 1 : 0);
        totalDelta -= deleteLen;
        return line.slice(0, idx) + line.slice(idx + deleteLen);
      }
      return line;
    } else {
      // Comment
      totalDelta += prefix.length;
      return prefix + line;
    }
  });

  const nextText = text.slice(0, lineStart) + newLines.join("\n") + text.slice(lineEnd);
  return {
    text: nextText,
    newStart: selStart,
    newEnd: Math.max(selStart, selEnd + totalDelta),
  };
}

export interface BracketMatch {
  char: string;
  pos: number;
  matchedPos: number;
  matchedLine: number;
  matchedCol: number;
  direction: "forward" | "backward";
}

const OPEN_TO_CLOSE: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

const CLOSE_TO_OPEN: Record<string, string> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

/** Finds the matching bracket for the bracket at or immediately before the caret. */
export function findBracketMatch(text: string, caretPos: number): BracketMatch | null {
  let checkPos = -1;
  let isOpening = false;
  let targetChar = "";

  if (caretPos > 0 && (OPEN_TO_CLOSE[text[caretPos - 1]!] || CLOSE_TO_OPEN[text[caretPos - 1]!])) {
    checkPos = caretPos - 1;
    targetChar = text[checkPos]!;
    isOpening = !!OPEN_TO_CLOSE[targetChar];
  } else if (caretPos < text.length && (OPEN_TO_CLOSE[text[caretPos]!] || CLOSE_TO_OPEN[text[caretPos]!])) {
    checkPos = caretPos;
    targetChar = text[checkPos]!;
    isOpening = !!OPEN_TO_CLOSE[targetChar];
  }

  if (checkPos === -1) return null;

  if (isOpening) {
    const matchingClose = OPEN_TO_CLOSE[targetChar]!;
    let depth = 1;
    for (let i = checkPos + 1; i < text.length; i++) {
      const c = text[i]!;
      if (c === targetChar) {
        depth++;
      } else if (c === matchingClose) {
        depth--;
        if (depth === 0) {
          const lines = text.slice(0, i).split("\n");
          return {
            char: targetChar,
            pos: checkPos,
            matchedPos: i,
            matchedLine: lines.length,
            matchedCol: lines[lines.length - 1]!.length + 1,
            direction: "forward",
          };
        }
      }
    }
  } else {
    const matchingOpen = CLOSE_TO_OPEN[targetChar]!;
    let depth = 1;
    for (let i = checkPos - 1; i >= 0; i--) {
      const c = text[i]!;
      if (c === targetChar) {
        depth++;
      } else if (c === matchingOpen) {
        depth--;
        if (depth === 0) {
          const lines = text.slice(0, i).split("\n");
          return {
            char: targetChar,
            pos: checkPos,
            matchedPos: i,
            matchedLine: lines.length,
            matchedCol: lines[lines.length - 1]!.length + 1,
            direction: "backward",
          };
        }
      }
    }
  }

  return null;
}

/** Duplicates the current line or selection. */
export function handleDuplicateLine(
  text: string,
  selStart: number,
  selEnd: number,
): { text: string; newStart: number; newEnd: number } {
  if (selStart === selEnd) {
    const lineStart = text.lastIndexOf("\n", selStart - 1) + 1;
    let lineEnd = text.indexOf("\n", selStart);
    if (lineEnd === -1) lineEnd = text.length;
    const currentLine = text.slice(lineStart, lineEnd);
    const insertText = "\n" + currentLine;
    const nextText = text.slice(0, lineEnd) + insertText + text.slice(lineEnd);
    const delta = insertText.length;
    return {
      text: nextText,
      newStart: selStart + delta,
      newEnd: selEnd + delta,
    };
  }

  const selected = text.slice(selStart, selEnd);
  const nextText = text.slice(0, selEnd) + selected + text.slice(selEnd);
  return {
    text: nextText,
    newStart: selEnd,
    newEnd: selEnd + selected.length,
  };
}

/** Moves the current line or selection up or down. */
export function handleMoveLine(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "up" | "down",
): { text: string; newStart: number; newEnd: number } | null {
  const lineStart = text.lastIndexOf("\n", selStart - 1) + 1;
  let lineEnd = text.indexOf("\n", selEnd);
  if (lineEnd === -1) lineEnd = text.length;

  if (direction === "up") {
    if (lineStart === 0) return null;
    const prevLineStart = text.lastIndexOf("\n", lineStart - 2) + 1;
    const prevLine = text.slice(prevLineStart, lineStart - 1);
    const currentChunk = text.slice(lineStart, lineEnd);

    const nextText = text.slice(0, prevLineStart) + currentChunk + "\n" + prevLine + text.slice(lineEnd);
    const delta = -(prevLine.length + 1);
    return {
      text: nextText,
      newStart: selStart + delta,
      newEnd: selEnd + delta,
    };
  } else {
    if (lineEnd === text.length) return null;
    let nextLineEnd = text.indexOf("\n", lineEnd + 1);
    if (nextLineEnd === -1) nextLineEnd = text.length;
    const nextLine = text.slice(lineEnd + 1, nextLineEnd);
    const currentChunk = text.slice(lineStart, lineEnd);

    const nextText = text.slice(0, lineStart) + nextLine + "\n" + currentChunk + text.slice(nextLineEnd);
    const delta = nextLine.length + 1;
    return {
      text: nextText,
      newStart: selStart + delta,
      newEnd: selEnd + delta,
    };
  }
}

export interface SearchMatch {
  index: number;
  length: number;
  line: number;
  col: number;
}

/** Finds all occurrences of a search query in the text. */
export function findAllMatches(
  text: string,
  query: string,
  caseSensitive = false,
): SearchMatch[] {
  if (!query) return [];
  const matches: SearchMatch[] = [];
  const src = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? query : query.toLowerCase();
  const qLen = query.length;

  let pos = 0;
  while ((pos = src.indexOf(target, pos)) !== -1) {
    const textBefore = text.slice(0, pos);
    const lines = textBefore.split("\n");
    matches.push({
      index: pos,
      length: qLen,
      line: lines.length,
      col: lines[lines.length - 1]!.length + 1,
    });
    pos += qLen;
  }
  return matches;
}


import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import type React from "react";
import {
  getWordAtCaret,
  getAutocompleteSuggestions,
  handleBracketInsert,
  handleBackspace,
  getIndentForNewLine,
  handleIndentLine,
  handleToggleComment,
  getDefaultTemplate,
  findBracketMatch,
  handleDuplicateLine,
  handleMoveLine,
  findAllMatches,
  type CompletionItem,
  type BracketMatch,
  type SearchMatch,
} from "./code-editor-utils";


// ----- prism loader (lazy) -----
declare global { interface Window { Prism?: any; } }

// CF language id → Prism language key. Only the common CP languages are mapped;
// anything else falls back to "cpp" which highlights most C-family syntax
// reasonably well.
export const PRISM_LANG_BY_CF_ID: Record<number, string> = {
  89: "cpp", 91: "cpp", 54: "cpp", 42: "cpp",
  31: "python", 7: "python", 70: "python",
  87: "java", 75: "rust", 98: "rust", 32: "go",
};

export function ensurePrism(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Prism) return Promise.resolve();
  return new Promise((res) => {
    const core = document.createElement("script");
    core.src = "https://cdn.jsdelivr.net/npm/prismjs@1.29.0/components/prism-core.min.js";
    core.onload = () => {
      const auto = document.createElement("script");
      auto.src = "https://cdn.jsdelivr.net/npm/prismjs@1.29.0/plugins/autoloader/prism-autoloader.min.js";
      auto.onload = () => res();
      document.head.appendChild(auto);
    };
    document.head.appendChild(core);
  });
}

// Highlight-overlay editor with:
// 1. Strict integer pixel metrics (14px font, 22px line-height) to prevent cursor/highlight drift
// 2. Synchronized line-number gutter
// 3. Auto-closing brackets/quotes with selection wrapping and smart backspace
// 4. Smart Enter auto-indentation (C++, Python, etc.)
// 5. Intelligent Competitive Programming autocomplete popup
export function CodeEditor({ value, onChange, langKey, onSave }: {
  value: string;
  onChange: (v: string) => void;
  langKey: string;
  onSave?: () => void;
}) {

  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const codeRef = useRef<HTMLElement | null>(null);
  const scrollPaneRef = useRef<HTMLDivElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);

  const [ready, setReady] = useState(false);
  useEffect(() => { ensurePrism().then(() => setReady(true)); }, []);

  // Autocomplete state
  const [suggestions, setSuggestions] = useState<CompletionItem[]>([]);
  const [showAc, setShowAc] = useState(false);
  const [acIndex, setAcIndex] = useState(0);
  const [acCoord, setAcCoord] = useState({ top: 30, left: 20 });

  // Search & Replace state
  const [showSearch, setShowSearch] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [currentMatchIdx, setCurrentMatchIdx] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Bracket match state
  const [bracketMatch, setBracketMatch] = useState<BracketMatch | null>(null);
  const [unmatchedBracket, setUnmatchedBracket] = useState(false);

  // Compute number of lines for gutter
  const lineCount = useMemo(() => {
    return Math.max(1, value.split("\n").length);
  }, [value]);

  // Cursor info for status bar (Ln, Col, Selected)
  const [cursorInfo, setCursorInfo] = useState({ line: 1, col: 1, selected: 0 });

  const updateCursorInfo = useCallback(() => {
    const ta = taRef.current;
    if (!ta) return;
    const pos = ta.selectionStart;
    const end = ta.selectionEnd;
    const textBefore = ta.value.slice(0, pos);
    const lines = textBefore.split("\n");
    const line = lines.length;
    const col = lines[lines.length - 1]!.length + 1;
    const selected = Math.abs(end - pos);
    setCursorInfo({ line, col, selected });

    // Keep caret inside scroll view
    const scrollPane = scrollPaneRef.current;
    if (scrollPane) {
      const caretTop = (line - 1) * 22;
      const visibleTop = scrollPane.scrollTop;
      const visibleBottom = visibleTop + scrollPane.clientHeight - 44;
      if (caretTop < visibleTop) {
        scrollPane.scrollTop = Math.max(0, caretTop);
      } else if (caretTop > visibleBottom) {
        scrollPane.scrollTop = caretTop - scrollPane.clientHeight + 44;
      }
    }

    // Bracket pairing check
    const bm = findBracketMatch(ta.value, pos);
    setBracketMatch(bm);
    if (!bm) {
      const prevChar = pos > 0 ? ta.value[pos - 1] : "";
      const currChar = pos < ta.value.length ? ta.value[pos] : "";
      const isBrack = "()[]{}".includes(prevChar || "") || "()[]{}".includes(currChar || "");
      setUnmatchedBracket(isBrack);
    } else {
      setUnmatchedBracket(false);
    }
  }, []);

  useEffect(() => {
    updateCursorInfo();
  }, [value, updateCursorInfo]);

  // Compute search matches
  const matches = useMemo(() => {
    if (!showSearch || !searchQuery) return [];
    return findAllMatches(value, searchQuery, matchCase);
  }, [value, searchQuery, matchCase, showSearch]);

  const jumpToMatch = useCallback(
    (idx: number) => {
      if (matches.length === 0) return;
      const targetIdx = (idx + matches.length) % matches.length;
      setCurrentMatchIdx(targetIdx);
      const m = matches[targetIdx]!;
      if (taRef.current) {
        taRef.current.focus();
        taRef.current.selectionStart = m.index;
        taRef.current.selectionEnd = m.index + m.length;
        const lineTop = (m.line - 1) * 22;
        if (scrollPaneRef.current) {
          scrollPaneRef.current.scrollTop = Math.max(0, lineTop - 66);
        }
      }
    },
    [matches],
  );

  const handleReplaceOne = useCallback(() => {
    if (!searchQuery || matches.length === 0) return;
    const idx = currentMatchIdx >= 0 ? currentMatchIdx : 0;
    const m = matches[idx];
    if (!m) return;
    const next = value.slice(0, m.index) + replaceQuery + value.slice(m.index + m.length);
    onChange(next);
    requestAnimationFrame(() => {
      jumpToMatch(idx % Math.max(1, matches.length - 1));
    });
  }, [searchQuery, matches, currentMatchIdx, value, replaceQuery, onChange, jumpToMatch]);

  const handleReplaceAll = useCallback(() => {
    if (!searchQuery || matches.length === 0) return;
    let nextText = "";
    let lastEnd = 0;
    for (const m of matches) {
      nextText += value.slice(lastEnd, m.index) + replaceQuery;
      lastEnd = m.index + m.length;
    }
    nextText += value.slice(lastEnd);
    onChange(nextText);
    setCurrentMatchIdx(-1);
  }, [searchQuery, matches, value, replaceQuery, onChange]);


  // Update Prism highlight element
  useEffect(() => {
    if (!ready || !codeRef.current) return;
    const Prism = window.Prism;
    if (!Prism) return;
    codeRef.current.className = `language-${langKey}`;
    // If value ends with \n, append another \n so <pre> preserves the blank bottom line
    codeRef.current.textContent = value.endsWith("\n") ? value + "\n" : value;
    Prism.highlightElement(codeRef.current);
  }, [value, langKey, ready]);

  // Measure exact caret pixel position using mirror
  const updateAcPosition = useCallback(() => {
    const ta = taRef.current;
    const mirror = mirrorRef.current;
    const scrollPane = scrollPaneRef.current;
    if (!ta || !mirror || !scrollPane) return;

    const caretPos = ta.selectionStart;
    mirror.textContent = ta.value.slice(0, caretPos);
    const span = document.createElement("span");
    span.textContent = "|";
    mirror.appendChild(span);

    // Gutter width is 44px
    const top = span.offsetTop + 24 - scrollPane.scrollTop;
    const left = span.offsetLeft + 44 - scrollPane.scrollLeft;

    // Keep within visible bounds
    const maxTop = Math.max(10, scrollPane.clientHeight - 190);
    const maxLeft = Math.max(10, scrollPane.clientWidth - 260);

    setAcCoord({
      top: Math.max(10, Math.min(maxTop, top)),
      left: Math.max(10, Math.min(maxLeft, left)),
    });
  }, []);

  // Check and trigger autocomplete based on caret position
  const checkAutocomplete = useCallback((codeText: string, caretPos: number) => {
    const wordInfo = getWordAtCaret(codeText, caretPos);
    if (wordInfo.word.length >= 1) {
      const list = getAutocompleteSuggestions(wordInfo.word, codeText, langKey);
      if (list.length > 0) {
        setSuggestions(list);
        setAcIndex(0);
        setShowAc(true);
        updateAcPosition();
        return;
      }
    }
    setShowAc(false);
  }, [langKey, updateAcPosition]);

  // Unified scroll handler
  const onScrollPaneScroll = () => {
    if (showAc) {
      updateAcPosition();
    }
  };

  // Insert a chosen completion suggestion
  const insertSuggestion = useCallback((item: CompletionItem) => {
    const ta = taRef.current;
    if (!ta) return;
    const caret = ta.selectionStart;
    const wordInfo = getWordAtCaret(value, caret);

    const before = value.slice(0, wordInfo.start);
    const after = value.slice(caret);
    const next = before + item.insertText + after;
    const newPos = wordInfo.start + item.insertText.length;

    onChange(next);
    setShowAc(false);

    requestAnimationFrame(() => {
      if (taRef.current) {
        taRef.current.focus();
        taRef.current.selectionStart = taRef.current.selectionEnd = newPos;
      }
    });
  }, [value, onChange]);

  // Advanced keyboard interactions:
  // - Autocomplete nav (Up/Down, Enter/Tab, Esc)
  // - Tab: 4 spaces
  // - Enter: Smart Indentation
  // - Backspace: Smart empty pair deletion
  // - Brackets: Auto-pairing and skip closing
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const s = ta.selectionStart;
    const en = ta.selectionEnd;

    // 1. Autocomplete navigation
    if (showAc && suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setAcIndex((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setAcIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = suggestions[acIndex];
        if (chosen) {
          insertSuggestion(chosen);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setShowAc(false);
        return;
      }
    }

    // 2. Tab / Shift+Tab -> Indent / Dedent
    if (e.key === "Tab") {
      e.preventDefault();
      const indRes = handleIndentLine(value, s, en, e.shiftKey);
      onChange(indRes.text);
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.selectionStart = indRes.newStart;
          taRef.current.selectionEnd = indRes.newEnd;
        }
      });
      setShowAc(false);
      return;
    }

    // 3. Ctrl+/ or Cmd+/ -> Toggle Line Comment
    if ((e.ctrlKey || e.metaKey) && e.key === "/") {
      e.preventDefault();
      const comRes = handleToggleComment(value, s, en, langKey);
      onChange(comRes.text);
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.selectionStart = comRes.newStart;
          taRef.current.selectionEnd = comRes.newEnd;
        }
      });
      setShowAc(false);
      return;
    }

    // 4. Ctrl+S or Cmd+S -> Trigger manual draft save
    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      onSave?.();
      return;
    }

    // 5. Ctrl+F / Cmd+F -> Find
    if ((e.ctrlKey || e.metaKey) && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      setShowSearch(true);
      if (s !== en) {
        const sel = value.slice(s, en);
        if (!sel.includes("\n")) setSearchQuery(sel);
      }
      setTimeout(() => searchInputRef.current?.select(), 50);
      return;
    }

    // 6. Ctrl+H / Cmd+H -> Replace
    if ((e.ctrlKey || e.metaKey) && (e.key === "h" || e.key === "H")) {
      e.preventDefault();
      setShowSearch(true);
      setShowReplace(true);
      if (s !== en) {
        const sel = value.slice(s, en);
        if (!sel.includes("\n")) setSearchQuery(sel);
      }
      setTimeout(() => searchInputRef.current?.select(), 50);
      return;
    }

    // 7. Alt+Shift+Down -> Duplicate line or selection
    if (e.altKey && e.shiftKey && e.key === "ArrowDown") {
      e.preventDefault();
      const dup = handleDuplicateLine(value, s, en);
      onChange(dup.text);
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.selectionStart = dup.newStart;
          taRef.current.selectionEnd = dup.newEnd;
        }
      });
      return;
    }

    // 8. Alt+ArrowUp -> Move line up
    if (e.altKey && !e.shiftKey && e.key === "ArrowUp") {
      const moved = handleMoveLine(value, s, en, "up");
      if (moved) {
        e.preventDefault();
        onChange(moved.text);
        requestAnimationFrame(() => {
          if (taRef.current) {
            taRef.current.selectionStart = moved.newStart;
            taRef.current.selectionEnd = moved.newEnd;
          }
        });
        return;
      }
    }

    // 9. Alt+ArrowDown -> Move line down
    if (e.altKey && !e.shiftKey && e.key === "ArrowDown") {
      const moved = handleMoveLine(value, s, en, "down");
      if (moved) {
        e.preventDefault();
        onChange(moved.text);
        requestAnimationFrame(() => {
          if (taRef.current) {
            taRef.current.selectionStart = moved.newStart;
            taRef.current.selectionEnd = moved.newEnd;
          }
        });
        return;
      }
    }


    // 3. Enter key -> Smart Indentation
    if (e.key === "Enter") {
      e.preventDefault();
      const { nextText, newCaret } = getIndentForNewLine(value, s);
      onChange(nextText);
      requestAnimationFrame(() => {
        if (taRef.current) {
          taRef.current.selectionStart = taRef.current.selectionEnd = newCaret;
        }
      });
      setShowAc(false);
      return;
    }

    // 4. Backspace -> Smart Pair Delete
    if (e.key === "Backspace") {
      const bsResult = handleBackspace(value, s, en);
      if (bsResult) {
        e.preventDefault();
        onChange(bsResult.text);
        requestAnimationFrame(() => {
          if (taRef.current) {
            taRef.current.selectionStart = taRef.current.selectionEnd = bsResult.newSel;
          }
        });
        setShowAc(false);
        return;
      }
    }

    // 5. Brackets & Quotes Auto-pairing
    if (["(", "[", "{", '"', "'", "`", ")", "]", "}"].includes(e.key)) {
      const bracketResult = handleBracketInsert(e.key, value, s, en);
      if (bracketResult) {
        e.preventDefault();
        onChange(bracketResult.text);
        requestAnimationFrame(() => {
          if (taRef.current) {
            taRef.current.selectionStart = taRef.current.selectionEnd = bracketResult.newSel;
          }
        });
        setShowAc(false);
        return;
      }
    }
  };

  const onKeyUp = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Check autocomplete after arrow keys or typing
    if (["ArrowLeft", "ArrowRight"].includes(e.key) || e.key.length === 1 || e.key === "Backspace") {
      if (taRef.current) {
        checkAutocomplete(taRef.current.value, taRef.current.selectionStart);
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const caret = e.target.selectionStart;
    onChange(val);
    checkAutocomplete(val, caret);
  };

  return (
    <div className="code-editor-frame">
      <div className="code-scroll-pane" ref={scrollPaneRef} onScroll={onScrollPaneScroll}>
        {/* Floating Search & Replace Widget */}
        {showSearch && (
          <div className="code-search-widget">
            <div className="code-search-row">
              <div className="code-search-input-wrap">
                <input
                  ref={searchInputRef}
                  type="text"
                  className="code-search-input"
                  placeholder="查找 / Find..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentMatchIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      jumpToMatch(e.shiftKey ? currentMatchIdx - 1 : currentMatchIdx + 1);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setShowSearch(false);
                      taRef.current?.focus();
                    }
                  }}
                />
                <span className="code-search-count">
                  {searchQuery ? `${matches.length > 0 ? (currentMatchIdx >= 0 ? currentMatchIdx + 1 : 1) : 0}/${matches.length}` : ""}
                </span>
              </div>
              <button
                type="button"
                className="code-search-btn"
                title="上一个 (Shift+Enter) / Previous"
                onClick={() => jumpToMatch(currentMatchIdx - 1)}
                disabled={matches.length === 0}
              >
                ▲
              </button>
              <button
                type="button"
                className="code-search-btn"
                title="下一个 (Enter) / Next"
                onClick={() => jumpToMatch(currentMatchIdx + 1)}
                disabled={matches.length === 0}
              >
                ▼
              </button>
              <button
                type="button"
                className={`code-search-btn ${matchCase ? "active" : ""}`}
                title="区分大小写 / Match Case"
                onClick={() => setMatchCase((v) => !v)}
              >
                Aa
              </button>
              <button
                type="button"
                className={`code-search-btn ${showReplace ? "active" : ""}`}
                title="切换替换 / Toggle Replace"
                onClick={() => setShowReplace((v) => !v)}
              >
                ⇄
              </button>
              <button
                type="button"
                className="code-search-btn"
                title="关闭 (Esc) / Close"
                onClick={() => {
                  setShowSearch(false);
                  taRef.current?.focus();
                }}
              >
                ✕
              </button>
            </div>
            {showReplace && (
              <div className="code-search-row">
                <input
                  type="text"
                  className="code-search-input"
                  placeholder="替换为 / Replace with..."
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleReplaceOne();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setShowSearch(false);
                      taRef.current?.focus();
                    }
                  }}
                />
                <button
                  type="button"
                  className="code-search-btn code-search-btn-action"
                  title="替换当前 / Replace"
                  onClick={handleReplaceOne}
                  disabled={matches.length === 0}
                >
                  替换
                </button>
                <button
                  type="button"
                  className="code-search-btn code-search-btn-action"
                  title="全部替换 / Replace All"
                  onClick={handleReplaceAll}
                  disabled={matches.length === 0}
                >
                  全部
                </button>
              </div>
            )}
          </div>
        )}

        {/* Hidden measurement mirror */}
        <div
          ref={mirrorRef}
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            visibility: "hidden",
            pointerEvents: "none",
            whiteSpace: "pre",
            fontFamily: "inherit",
            fontSize: "14px",
            lineHeight: "22px",
            padding: "12px 14px",
            boxSizing: "border-box",
          }}
        />

        <div className="code-content-grid">
          {/* Sticky Line Numbers Gutter */}
          <div className="code-gutter" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i + 1} className="code-gutter-line">{i + 1}</div>
            ))}
          </div>

          {/* Unified Layers */}
          <div className="code-layers">
            <pre className="code-pre" ref={preRef} aria-hidden="true">
              <code ref={codeRef} className={`language-${langKey}`}>{value}</code>
            </pre>

            <textarea
              ref={taRef}
              className="code-ta"
              value={value}
              onChange={handleChange}
              onKeyDown={onKeyDown}
              onKeyUp={(e) => {
                onKeyUp(e);
                updateCursorInfo();
              }}
              onClick={() => {
                if (taRef.current) {
                  checkAutocomplete(taRef.current.value, taRef.current.selectionStart);
                }
                updateCursorInfo();
              }}
              onSelect={updateCursorInfo}
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              placeholder="// your code here"
            />
          </div>
        </div>

        {/* Floating Autocomplete Popup */}
        {showAc && suggestions.length > 0 && (
          <div
            className="code-autocomplete-popup"
            style={{
              top: `${acCoord.top}px`,
              left: `${acCoord.left}px`,
            }}
          >
            {suggestions.map((item, idx) => (
              <div
                key={item.label + idx}
                className={`code-autocomplete-item ${idx === acIndex ? "selected" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertSuggestion(item);
                }}
              >
                <span className="code-autocomplete-label">{item.label}</span>
                {item.detail && (
                  <span className="code-autocomplete-detail">{item.detail}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Editor Status Bar */}
      <div className="code-status-bar">
        <div className="code-status-left">
          <span className="code-status-item">
            Ln {cursorInfo.line}, Col {cursorInfo.col}
          </span>
          {cursorInfo.selected > 0 && (
            <span className="code-status-item code-status-selected">
              ({cursorInfo.selected} selected)
            </span>
          )}
          {bracketMatch && (
            <span
              className="code-status-item code-status-bracket"
              title={`Matching ${bracketMatch.char} at Ln ${bracketMatch.matchedLine}, Col ${bracketMatch.matchedCol}`}
            >
              ⟷ {bracketMatch.char} Ln {bracketMatch.matchedLine}:{bracketMatch.matchedCol}
            </span>
          )}
          {unmatchedBracket && (
            <span className="code-status-item code-status-bracket-unmatched" title="括号未闭合 / Unmatched bracket">
              ⚠️ 未匹配括号
            </span>
          )}
          <span className="code-status-item">
            {lineCount} lines, {value.length} chars
          </span>
        </div>
        <div className="code-status-right">
          <button
            type="button"
            className="code-status-item code-search-btn"
            style={{ border: "none", background: "transparent", cursor: "pointer", padding: "0 4px" }}
            onClick={() => {
              setShowSearch(true);
              setTimeout(() => searchInputRef.current?.select(), 50);
            }}
            title="查找与替换 (Ctrl+F / ⌘F) / Find and Replace"
          >
            🔍 查找
          </button>
          <span className="code-status-item code-status-badge">
            {langKey.toUpperCase()}
          </span>
          <span className="code-status-item">UTF-8</span>
          <span className="code-status-item">4 spaces</span>
          <span className="code-status-item code-status-hint">
            Ctrl+S / ⌘S save
          </span>
        </div>
      </div>
    </div>
  );
}


import React, { useState, useEffect, useRef, useMemo } from "react";
import type { SubmissionResult } from "./NativeCfTabs";
import { useLang } from "../i18n";
import { PersistentCfFrame } from "../chrome";
import { ensurePrism } from "../CodeEditor";
import type { CfFrameHandle } from "../shared";
import { verdictLabel, verdictTitle, verdictTone } from "./NativeCfTabs";

interface SubmissionViewerModalProps {
  submission: SubmissionResult;
  onClose: () => void;
  onLoadIntoEditor?: (code: string, problemIndex: string, langId?: number) => void;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function repairGluedCode(raw: string): string {
  let s = raw;
  const lineCount = (s.match(/\n/g) || []).length;
  const directiveCount = (s.match(/#(?:include|define|pragma|ifdef|ifndef|endif)/g) || []).length;

  if (lineCount < 5 && (directiveCount >= 2 || (s.length > 150 && s.includes(";")))) {
    s = s.replace(/(\S)\s*(#(?:include|define|pragma|ifdef|ifndef|endif|if|else)\b)/g, "$1\n$2");
    s = s.replace(/(#include\s*[<"][^>"]+[>"])\s*([A-Za-z0-9_])/g, "$1\n$2");
    s = s.replace(/;(?=[A-Za-z0-9_#])/g, ";\n");
    s = s.replace(/\{(?=[A-Za-z0-9_#])/g, "{\n");
    s = s.replace(/\}(?=[A-Za-z0-9_#])/g, "}\n");
  }
  return s;
}

function cleanAndFormatCode(rawCode: string): string {
  let c = rawCode
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\u200B/g, "");

  c = repairGluedCode(c);
  c = c.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = c.split("\n").map((l) => l.trimEnd());
  const cleaned: string[] = [];
  let emptyCount = 0;
  for (const line of lines) {
    if (line.trim() === "") {
      emptyCount++;
      if (emptyCount <= 2) cleaned.push("");
    } else {
      emptyCount = 0;
      cleaned.push(line);
    }
  }
  return cleaned.join("\n").trim() + "\n";
}

function detectPrismLang(programmingLanguage: string): string {
  const l = programmingLanguage.toLowerCase();
  if (l.includes("c++") || l.includes("g++") || l.includes("clang++")) return "cpp";
  if (l.includes("python") || l.includes("pypy")) return "python";
  if (l.includes("java")) return "java";
  if (l.includes("rust")) return "rust";
  if (l.includes("go")) return "go";
  if (l.includes("c#") || l.includes("csharp")) return "csharp";
  if (l.includes("javascript") || l.includes("node")) return "javascript";
  if (l.includes("kotlin")) return "kotlin";
  if (l.includes("pascal")) return "pascal";
  if (l.includes("ruby")) return "ruby";
  return "cpp";
}

export function SubmissionViewerModal({
  submission,
  onClose,
  onLoadIntoEditor,
}: SubmissionViewerModalProps) {
  const [lang] = useLang();
  const cacheKey = `cfapp:sub-code:${submission.contestId}:${submission.id}`;

  const [code, setCode] = useState<string | null>(() => {
    try {
      const stored = localStorage.getItem(cacheKey);
      if (stored && stored.trim().length > 0) {
        // If stored code looks collapsed, don't use the corrupted version
        const lines = stored.split("\n");
        if (lines.length === 1 && stored.length > 100 && stored.includes("#include")) {
          return null;
        }
        return stored;
      }
      return null;
    } catch {
      return null;
    }
  });

  const [loading, setLoading] = useState(() => !code);
  const [viewMode, setViewMode] = useState<"custom" | "cf">("custom");
  const [copied, setCopied] = useState(false);
  const [formattedFeedback, setFormattedFeedback] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [prismReady, setPrismReady] = useState(false);
  const [extractFailed, setExtractFailed] = useState(false);
  const [frameReloadKey, setFrameReloadKey] = useState(0);

  const frameRef = useRef<CfFrameHandle>(null);
  const cfSubmissionUrl = `https://codeforces.com/contest/${submission.contestId}/submission/${submission.id}`;

  // Automatically sync login information on modal open
  useEffect(() => {
    try {
      (window as any).cfapp?.syncLogin?.().catch(() => {});
    } catch {}
  }, []);

  // Ensure Prism syntax highlighter is loaded
  useEffect(() => {
    ensurePrism().then(() => {
      setPrismReady(true);
    });
  }, []);

  // Fetch from backend API / persistent cache
  useEffect(() => {
    let cancelled = false;

    // If already in local cache, show it
    try {
      const localCached = localStorage.getItem(cacheKey);
      if (localCached && !code) {
        const lines = localCached.split("\n");
        if (!(lines.length === 1 && localCached.length > 100 && localCached.includes("#include"))) {
          setCode(localCached);
          setLoading(false);
        }
      }
    } catch {}

    fetch(`/api/contests/${submission.contestId}/submissions/${submission.id}/source`)
      .then((r) => r.json())
      .then((res) => {
        if (cancelled) return;
        if (res.ok && typeof res.code === "string" && res.code.trim().length > 0) {
          setCode(res.code);
          setLoading(false);
          setExtractFailed(false);
          try {
            localStorage.setItem(cacheKey, res.code);
          } catch {}
        }
      })
      .catch(() => {});

    // Fallback timer: if neither backend nor webview returned code within 6s, show fallback switch
    const timer = setTimeout(() => {
      if (!cancelled && !code) {
        setLoading(false);
        setExtractFailed(true);
      }
    }, 6000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [submission.contestId, submission.id, cacheKey, frameReloadKey]);

  // Handle ESC key to close modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleSourceExtracted = (extractedCode: string) => {
    if (extractedCode && extractedCode.trim().length > 0) {
      const cleaned = cleanAndFormatCode(extractedCode);
      setCode(cleaned);
      setLoading(false);
      setExtractFailed(false);
      try {
        localStorage.setItem(cacheKey, cleaned);
      } catch {}

      // Persist to server disk cache and format with clang-format
      fetch(`/api/contests/${submission.contestId}/submissions/${submission.id}/source`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: extractedCode,
          language: submission.programmingLanguage,
        }),
      })
        .then((r) => r.json())
        .then((res) => {
          if (res.ok && typeof res.code === "string" && res.code.trim().length > 0) {
            setCode(res.code);
            try {
              localStorage.setItem(cacheKey, res.code);
            } catch {}
          }
        })
        .catch(() => {});
    }
  };

  const handleRetry = () => {
    setRetrying(true);
    // 1. Wipe local cache
    try {
      localStorage.removeItem(cacheKey);
    } catch {}
    setCode(null);
    setLoading(true);
    setExtractFailed(false);

    // 2. Reload embedded frame to re-trigger extraction with fresh DOM
    setFrameReloadKey((k) => k + 1);

    // 3. Request backend with ?refresh=1 to bypass and invalidate disk cache
    fetch(`/api/contests/${submission.contestId}/submissions/${submission.id}/source?refresh=1`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && typeof res.code === "string" && res.code.trim().length > 0) {
          setCode(res.code);
          setLoading(false);
          setExtractFailed(false);
          try {
            localStorage.setItem(cacheKey, res.code);
          } catch {}
        }
      })
      .catch(() => {})
      .finally(() => {
        setTimeout(() => setRetrying(false), 500);
      });
  };

  const handleFormatCode = () => {
    if (!code) return;
    fetch(`/api/contests/${submission.contestId}/submissions/${submission.id}/source`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        language: submission.programmingLanguage,
      }),
    })
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && typeof res.code === "string") {
          setCode(res.code);
          try {
            localStorage.setItem(cacheKey, res.code);
          } catch {}
        } else {
          const clientFormatted = cleanAndFormatCode(code);
          setCode(clientFormatted);
          try {
            localStorage.setItem(cacheKey, clientFormatted);
          } catch {}
        }
        setFormattedFeedback(true);
        setTimeout(() => setFormattedFeedback(false), 2000);
      })
      .catch(() => {
        const clientFormatted = cleanAndFormatCode(code);
        setCode(clientFormatted);
        try {
          localStorage.setItem(cacheKey, clientFormatted);
        } catch {}
        setFormattedFeedback(true);
        setTimeout(() => setFormattedFeedback(false), 2000);
      });
  };

  const codeRef = useRef<HTMLElement | null>(null);
  const langKey = detectPrismLang(submission.programmingLanguage);

  // Syntax highlight code element with Prism autoloader
  useEffect(() => {
    if (!codeRef.current || !code) return;
    let cancelled = false;
    ensurePrism().then(() => {
      if (cancelled || !codeRef.current) return;
      const Prism = (window as any).Prism;
      if (!Prism) return;
      codeRef.current.className = `language-${langKey}`;
      codeRef.current.textContent = code;
      try {
        Prism.highlightElement(codeRef.current);
      } catch {}
    });
    return () => {
      cancelled = true;
    };
  }, [code, langKey, prismReady]);

  const handleCopy = () => {
    if (!code) return;
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const lines = useMemo(() => {
    if (!code) return [];
    return code.split("\n");
  }, [code]);

  return (
    <div className="sub-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="sub-modal-dialog" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <header className="sub-modal-header">
          <div className="sub-modal-header-info">
            <span className="sub-modal-title">
              {lang === "zh" ? "提交代码详情" : "Submission"} #{submission.id}
            </span>
            <span className="sub-modal-problem-pill">
              {submission.contestId}{submission.problemIndex}
            </span>
            <span
              className={`verdict-pill ${verdictTone(submission.verdict)}`}
              title={verdictTitle(submission.verdict)}
            >
              {verdictLabel(submission.verdict)}
            </span>
            <span className="sub-modal-stat-pill">
              {submission.programmingLanguage}
            </span>
            <span className="sub-modal-stat-pill">
              {submission.timeConsumedMillis} ms
            </span>
            <span className="sub-modal-stat-pill">
              {submission.memoryConsumedBytes
                ? `${Math.round(submission.memoryConsumedBytes / 1024)} KB`
                : "—"}
            </span>
          </div>

          <div className="sub-modal-header-actions">
            {/* View Mode Toggle */}
            <div className="sub-modal-tab-group">
              <button
                type="button"
                className={`sub-modal-tab-btn ${viewMode === "custom" ? "active" : ""}`}
                onClick={() => setViewMode("custom")}
                title={lang === "zh" ? "查看原生高亮代码" : "View syntax highlighted code"}
              >
                📄 {lang === "zh" ? "代码视图" : "Code View"}
              </button>
              <button
                type="button"
                className={`sub-modal-tab-btn ${viewMode === "cf" ? "active" : ""}`}
                onClick={() => setViewMode("cf")}
                title={lang === "zh" ? "切换到 Codeforces 原生页面" : "View Codeforces native page"}
              >
                🌐 {lang === "zh" ? "CF 原生页面" : "CF Webview"}
              </button>
            </div>

            {/* Retry / Re-fetch Button (Always available in Code View) */}
            {viewMode === "custom" && (
              <button
                type="button"
                className="sub-modal-action-btn"
                onClick={handleRetry}
                disabled={retrying}
                title={lang === "zh" ? "清除缓存并重新拉取代码" : "Clear cache and re-fetch code"}
              >
                🔄 {retrying ? (lang === "zh" ? "拉取中…" : "Fetching…") : (lang === "zh" ? "重新拉取" : "Retry")}
              </button>
            )}

            {/* Format Button */}
            {viewMode === "custom" && code && (
              <button
                type="button"
                className="sub-modal-action-btn"
                onClick={handleFormatCode}
                title={lang === "zh" ? "代码自动排版与格式化" : "Format code"}
              >
                {formattedFeedback ? (lang === "zh" ? "✓ 已格式化" : "✓ Formatted") : (lang === "zh" ? "✨ 格式化" : "✨ Format")}
              </button>
            )}

            {/* Copy Button */}
            {viewMode === "custom" && code && (
              <button
                type="button"
                className="sub-modal-action-btn"
                onClick={handleCopy}
                title={lang === "zh" ? "复制完整代码" : "Copy code"}
              >
                {copied ? (lang === "zh" ? "✓ 已复制" : "✓ Copied") : (lang === "zh" ? "📋 复制代码" : "📋 Copy")}
              </button>
            )}

            {/* Load into Editor Button */}
            {viewMode === "custom" && code && onLoadIntoEditor && (
              <button
                type="button"
                className="sub-modal-action-btn"
                onClick={() => {
                  onLoadIntoEditor(code, submission.problemIndex);
                  onClose();
                }}
                title={lang === "zh" ? "将此代码载入到编辑器" : "Load into problem editor"}
              >
                ⚡ {lang === "zh" ? "载入编辑器" : "Edit Code"}
              </button>
            )}

            {/* CF Webview Refresh Button */}
            {viewMode === "cf" && (
              <button
                type="button"
                className="sub-modal-action-btn"
                onClick={() => frameRef.current?.reload()}
                title={lang === "zh" ? "刷新原生页面" : "Reload native page"}
              >
                ⟳ {lang === "zh" ? "刷新页面" : "Reload"}
              </button>
            )}

            {/* Close Button */}
            <button
              type="button"
              className="sub-modal-close-btn"
              onClick={onClose}
              title={lang === "zh" ? "关闭 (Esc)" : "Close (Esc)"}
            >
              ✕
            </button>
          </div>
        </header>

        {/* Modal Body */}
        <div className="sub-modal-body">
          {/* Custom Code View Mode */}
          {viewMode === "custom" && (
            <div className="sub-modal-code-section">
              {code ? (
                <div className="sub-code-viewer-wrap">
                  {/* Line numbers gutter */}
                  <div className="sub-code-gutter" aria-hidden="true">
                    {lines.map((_, i) => (
                      <div key={i} className="sub-code-line-num">
                        {i + 1}
                      </div>
                    ))}
                  </div>

                  {/* Highlighted code block */}
                  <div className="sub-code-container">
                    <pre className="code-pre sub-code-pre">
                      <code
                        ref={codeRef}
                        className={`language-${langKey}`}
                      >
                        {code}
                      </code>
                    </pre>
                  </div>
                </div>
              ) : loading ? (
                <div className="sub-modal-loading-state">
                  <div className="sub-modal-spinner" />
                  <span>
                    {lang === "zh"
                      ? "正在从 Codeforces 提取并格式化源代码…"
                      : "Extracting and formatting source code…"}
                  </span>
                </div>
              ) : (
                <div className="sub-modal-failed-state">
                  <p>
                    {lang === "zh"
                      ? "未能直接提取到源代码（可能受 Cloudflare 验证或尚未加载完成）。"
                      : "Could not directly extract source code."}
                  </p>
                  <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.8rem", justifyContent: "center" }}>
                    <button
                      type="button"
                      className="sub-modal-switch-btn"
                      onClick={handleRetry}
                    >
                      🔄 {lang === "zh" ? "重新拉取 (Retry)" : "Retry"}
                    </button>
                    <button
                      type="button"
                      className="sub-modal-switch-btn"
                      onClick={() => setViewMode("cf")}
                    >
                      🌐 {lang === "zh" ? "直接查看 CF 原生页面" : "Switch to CF Webview"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Codeforces Native Webview Mode (always stays inside the modal window) */}
          <div
            className="sub-modal-frame-section"
            style={{
              display: viewMode === "cf" ? "block" : "none",
              position: viewMode === "cf" ? "relative" : "absolute",
              width: "100%",
              height: "100%",
              pointerEvents: viewMode === "cf" ? "auto" : "none",
              opacity: viewMode === "cf" ? 1 : 0,
            }}
          >
            <PersistentCfFrame
              ref={frameRef}
              url={cfSubmissionUrl}
              active={true}
              embedded={true}
              reloadKey={frameReloadKey}
              zoomStorageId="sub-view"
              onSourceCodeExtracted={handleSourceExtracted}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

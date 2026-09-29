import { useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import type { Contest, Problem, Standings, SubmissionResult } from "../../api";
import { isElectronApp } from "../shared";
import { CodeEditor, PRISM_LANG_BY_CF_ID } from "../CodeEditor";
import { getDefaultTemplate } from "../code-editor-utils";
import { useLang } from "../i18n";
import { SubmissionViewerModal } from "./SubmissionViewerModal";

type LangOption = { name: string; id: number };

export type NativeSubmitSeed = {
  nonce: number;
  contestId: number;
  problemIndex: string;
  code: string;
  languageId?: number;
};

export type SubmissionWatch = {
  attemptId: number;
  contestId: number;
  problemIndex: string;
  startedAt: number;
};

export type { SubmissionResult };

function text(lang: string, zh: string, en: string): string {
  return lang === "en" ? en : zh;
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body as T;
}

function readNativeCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return (JSON.parse(raw)?.data ?? null) as T | null;
  } catch {
    return null;
  }
}

function writeNativeCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify({ data, savedAt: Date.now() }));
  } catch {}
}

function standingsCacheKey(contestId: number, page: number, handle: string): string {
  return `cfapp:native-standings:${contestId}:${page}:${handle.trim().toLowerCase()}`;
}

function submissionsCacheKey(contestId: number, page: number): string {
  return `cfapp:native-submissions:${contestId}:${page}`;
}

export function formatPenalty(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}:${String(rest).padStart(2, "0")}` : String(rest);
}

export function verdictLabel(verdict: string): string {
  const labels: Record<string, string> = {
    OK: "AC",
    WRONG_ANSWER: "WA",
    TIME_LIMIT_EXCEEDED: "TLE",
    MEMORY_LIMIT_EXCEEDED: "MLE",
    RUNTIME_ERROR: "RE",
    COMPILATION_ERROR: "CE",
    IDLENESS_LIMIT_EXCEEDED: "ILE",
    PRESENTATION_ERROR: "PE",
    SECURITY_VIOLATED: "SV",
    CRASHED: "CRASH",
    INPUT_PREPARATION_CRASHED: "IPC",
    CHALLENGED: "HACKED",
    SKIPPED: "SKIP",
    TESTING: "TESTING",
  };
  if (!verdict) return "QUEUE";
  return labels[verdict] || verdict.replaceAll("_", " ");
}

export function verdictTitle(verdict: string): string {
  return verdict ? verdict.replaceAll("_", " ") : "In queue";
}

export function verdictTone(verdict: string): string {
  if (verdict === "OK") return "ok";
  if (!verdict || verdict === "TESTING") return "pending";
  return "err";
}

/**
 * Why submitting is impossible outside the Electron shell.
 *
 * Codeforces gates its submit form behind a Cloudflare Turnstile widget, and a
 * Turnstile sitekey is bound to the hostnames its owner registered — here,
 * codeforces.com. Our browser build serves CF pages from localhost through the
 * /cf/ reverse proxy (src/server-lib/cf-proxy.ts), so the widget sees the wrong
 * origin and refuses to issue a token. Nothing on our side can change that; it
 * is the anti-automation guarantee Turnstile is designed to provide.
 *
 * The Electron build has no such problem: it loads codeforces.com for real in a
 * <webview> under the persist:cf partition, so the widget runs on its own
 * domain. Standings and My submissions still work in the browser because they
 * are read-only and go through the server-side cookie jar rather than Turnstile.
 */
export function CfSubmitUnsupported() {
  const [lang] = useLang();
  return (
    <div className="native-notice" role="note">
      <strong>{text(lang, "浏览器模式无法完成 Codeforces 验证", "Submitting is not available in the browser")}</strong>
      <p>
        {text(
          lang,
          "Codeforces 的提交页受 Cloudflare Turnstile 保护，而 Turnstile 的 sitekey 绑定在 codeforces.com 域名上。本地内嵌页面来自 localhost，因此无法通过校验——这是 Turnstile 的设计，不是本应用的缺陷。",
          "The Codeforces submit page is protected by Cloudflare Turnstile, whose sitekey is bound to the codeforces.com domain. Pages embedded here are served from localhost, so the widget refuses to validate — that is Turnstile working as designed, not a bug in this app.",
        )}
      </p>
      <p>
        {text(
          lang,
          "要提交代码，请使用桌面版（bun start）。它在 webview 里真实加载 codeforces.com，验证可以正常完成。榜单和我的提交在浏览器里不受影响。",
          "To submit, use the desktop app (bun start). It loads codeforces.com for real in a webview, where verification completes normally. Standings and My submissions are unaffected in the browser.",
        )}
      </p>
    </div>
  );
}

export function NativeSubmitPage({
  contest,
  initialProblemIndex,
  seed,
  onContinueInBrowser,
  verificationPanel,
}: {
  contest: Contest;
  initialProblemIndex: string | null;
  seed: NativeSubmitSeed | null;
  onContinueInBrowser: (code: string, problemIndex: string, languageId: number) => void;
  verificationPanel?: ReactNode;
}) {
  const [lang] = useLang();
  const [problems, setProblems] = useState<Problem[]>([]);
  const [languages, setLanguages] = useState<LangOption[]>([]);
  const [problemIndex, setProblemIndex] = useState(seed?.problemIndex || initialProblemIndex || "");
  const [languageId, setLanguageId] = useState(seed?.languageId || 89);
  const [code, setCode] = useState(seed?.code || "");
  const initialDraftKey = seed?.code ? `${contest.id}:${seed.problemIndex}` : "";
  const [draftReadyKey, setDraftReadyKey] = useState(initialDraftKey);
  const [draftState, setDraftState] = useState("");
  const [result, setResult] = useState<{ tone: "ok" | "err" | "busy"; message: string } | null>(null);
  const skipDraftLoad = useRef(!!seed?.code);
  const appliedSeed = useRef<number | null>(seed?.nonce ?? null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchJson<Problem[]>(`/api/contests/${contest.id}/problems`),
      fetchJson<LangOption[]>("/api/languages"),
    ]).then(([nextProblems, nextLanguages]) => {
      if (cancelled) return;
      setProblems(nextProblems);
      setLanguages(nextLanguages);
      setProblemIndex((current) => current || nextProblems[0]?.index || "");
    }).catch((error) => {
      if (!cancelled) setResult({ tone: "err", message: errorMessage(error) });
    });
    return () => { cancelled = true; };
  }, [contest.id]);

  useEffect(() => {
    if (!seed || seed.contestId !== contest.id) return;
    if (appliedSeed.current === seed.nonce) return;
    appliedSeed.current = seed.nonce;
    skipDraftLoad.current = seed.problemIndex !== problemIndex;
    setProblemIndex(seed.problemIndex);
    setCode(seed.code);
    setDraftReadyKey(`${contest.id}:${seed.problemIndex}:${seed.languageId ?? languageId}`);
    if (seed.languageId) setLanguageId(seed.languageId);
  }, [seed, contest.id, problemIndex, languageId]);

  useEffect(() => {
    if (!problemIndex) return;
    if (skipDraftLoad.current) {
      skipDraftLoad.current = false;
      setDraftReadyKey(`${contest.id}:${problemIndex}:${languageId}`);
      return;
    }
    let cancelled = false;
    setDraftReadyKey("");
    fetchJson<{ code?: string }>(`/api/draft/${contest.id}/${problemIndex}?lang=${languageId}`)
      .then((body) => {
        if (cancelled) return;
        setCode(body.code || "");
        setDraftReadyKey(`${contest.id}:${problemIndex}:${languageId}`);
      })
      .catch((error) => { if (!cancelled) setResult({ tone: "err", message: errorMessage(error) }); });
    return () => { cancelled = true; };
  }, [contest.id, problemIndex, languageId]);

  useEffect(() => {
    if (!problemIndex || draftReadyKey !== `${contest.id}:${problemIndex}:${languageId}`) return;
    const timer = setTimeout(() => {
      fetch(`/api/draft/${contest.id}/${problemIndex}?lang=${languageId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, langId: languageId }),
      }).then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setDraftState(text(lang, "草稿已保存", "Draft saved"));
      }).catch(() => setDraftState(text(lang, "草稿保存失败", "Draft save failed")));
    }, 500);
    return () => clearTimeout(timer);
  }, [code, contest.id, problemIndex, languageId, draftReadyKey, lang]);

  const saveDraftNow = () => {
    if (!problemIndex) return;
    setDraftState(text(lang, "正在保存…", "Saving…"));
    fetch(`/api/draft/${contest.id}/${problemIndex}?lang=${languageId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, langId: languageId }),
    })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setDraftState(text(lang, "草稿已保存 ✓", "Draft saved ✓"));
      })
      .catch(() => setDraftState(text(lang, "草稿保存失败", "Draft save failed")));
  };

  const submit = () => {
    if (!isElectronApp) return;
    if (!problemIndex || !code.trim()) {
      setResult({ tone: "err", message: text(lang, "请选择题目并填写代码。", "Pick a problem and enter code.") });
      return;
    }
    setResult(null);
    onContinueInBrowser(code, problemIndex, languageId);
  };

  const langKey = PRISM_LANG_BY_CF_ID[languageId] || "cpp";

  return (
    <div className="container native-cf-page">
      <div className="card native-submit">
        <header className="native-page-head">
          <div>
            <span className="native-page-kicker">{contest.id}</span>
            <h1>{text(lang, "提交代码", "Submit solution")}</h1>
          </div>
          <span className="native-page-note">
            {isElectronApp
              ? text(lang, "使用已登录会话提交", "Uses your signed-in session")
              : text(lang, "浏览器模式：可编辑与保存草稿，不能提交", "Browser mode: edit and save drafts, but no submitting")}
          </span>
        </header>
        <div className="native-submit-controls">
          <label>
            <span>{text(lang, "题目", "Problem")}</span>
            <select value={problemIndex} onChange={(event) => { setDraftReadyKey(""); setProblemIndex(event.target.value); setResult(null); }}>
              {problems.map((problem) => <option key={problem.index} value={problem.index}>{problem.index}. {problem.name}</option>)}
            </select>
          </label>
          <label>
            <span>{text(lang, "语言", "Language")}</span>
            <select value={languageId} onChange={(event) => setLanguageId(Number(event.target.value))}>
              {languages.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="primary native-submit-button"
            disabled={!problemIndex || !isElectronApp}
            title={isElectronApp ? undefined : text(lang, "浏览器模式无法完成 Codeforces 验证", "Submitting is not available in the browser")}
            onClick={submit}
          >
            <span>{text(lang, "提交", "Submit")}</span>
          </button>
          <button
            type="button"
            className="editor-template-btn"
            onClick={() => {
              const tpl = getDefaultTemplate(langKey);
              if (!tpl) return;
              if (
                !code.trim() ||
                window.confirm(text(lang, "当前已有代码，确定替换为模板吗？", "Replace current code with template?"))
              ) {
                setCode(tpl);
              }
            }}
            title={text(lang, "插入当前语言快速 I/O 模板", "Insert template")}
          >
            <span>⚡</span>
            <span>{text(lang, "模板", "Template")}</span>
          </button>
          <button
            type="button"
            className="editor-reset-btn"
            onClick={() => {
              if (!code.trim()) return;
              if (window.confirm(text(lang, "确定重置并清空当前代码吗？", "Reset and clear current code?"))) {
                setCode("");
              }
            }}
            title={text(lang, "重置并清空当前代码", "Reset code")}
          >
            <span>↺</span>
            <span>{text(lang, "重置", "Reset")}</span>
          </button>
        </div>
        {/* The editor and draft autosave stay fully usable in the browser —
            only the submit step is blocked by Turnstile's domain binding. */}
        {!isElectronApp && <CfSubmitUnsupported />}
        <CodeEditor value={code} onChange={setCode} langKey={langKey} onSave={saveDraftNow} />
        <div className="native-submit-foot">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>{draftState}</span>
          </div>
        </div>
        {result && <div className={`native-result ${result.tone}`}>{result.message}</div>}
        {verificationPanel}
      </div>
    </div>
  );
}

export function NativeStandingsPage({ contest, refreshTick }: { contest: Contest; refreshTick: number }) {
  const [lang] = useLang();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [handle, setHandle] = useState("");
  const [friendsList, setFriendsList] = useState<string[]>([]);
  const [data, setData] = useState<Standings | null>(() => readNativeCache(standingsCacheKey(contest.id, 1, "")));
  const [loading, setLoading] = useState(() => !readNativeCache(standingsCacheKey(contest.id, 1, "")));
  const [error, setError] = useState("");
  const pageSize = 50;

  useEffect(() => {
    fetchJson<{ ok: boolean; friends: { handle: string }[] }>("/api/friends")
      .then((res) => {
        if (res?.friends) {
          setFriendsList(res.friends.map((f) => f.handle));
        }
      })
      .catch(() => {});
  }, [refreshTick]);

  const friendSet = useMemo(() => new Set(friendsList.map((h) => h.toLowerCase())), [friendsList]);

  useEffect(() => {
    let cancelled = false;
    const effectiveHandle = handle;
    const cacheKey = standingsCacheKey(contest.id, page, effectiveHandle);
    const cached = readNativeCache<Standings>(cacheKey);
    if (cached) setData(cached);
    else setLoading(true);
    setError("");
    const params = new URLSearchParams({ from: String((page - 1) * pageSize + 1), count: String(pageSize) });
    if (effectiveHandle) params.set("handles", effectiveHandle);
    if (refreshTick > 0) params.set("refresh", "1");
    fetchJson<Standings>(`/api/contests/${contest.id}/standings?${params}`)
      .then((body) => {
        if (cancelled) return;
        setData(body);
        writeNativeCache(cacheKey, body);
      })
      .catch((err) => { if (!cancelled && !cached) setError(errorMessage(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [contest.id, page, handle, refreshTick]);

  const applyHandle = () => {
    setPage(1);
    setHandle(query.trim());
  };

  return (
    <div className="container native-cf-page">
      <div className="card native-table-card">
        <header className="native-page-head">
          <div><span className="native-page-kicker">{contest.id}</span><h1>{text(lang, "比赛榜单", "Standings")}</h1></div>
          <span className="native-page-note">{data?.contest.name || contest.name}</span>
        </header>
        <div className="native-toolbar">
          <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") applyHandle(); }} placeholder={text(lang, "精确查询 Handle", "Exact handle lookup")} />
          <button onClick={applyHandle}>{text(lang, "查询", "Find")}</button>
          {handle && <button onClick={() => { setQuery(""); setHandle(""); setPage(1); }}>{text(lang, "清除", "Clear")}</button>}
          <span className="native-toolbar-spacer" />
          <button disabled={page === 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button>
          <span>{text(lang, `第 ${page} 页`, `Page ${page}`)}</span>
          <button disabled={loading || (data?.rows.length || 0) < pageSize || !!handle} onClick={() => setPage((value) => value + 1)}>›</button>
        </div>
        {error && <div className="native-result err">{error}</div>}
        {loading && !data ? <div className="loading">{text(lang, "正在加载榜单…", "Loading standings…")}</div> : (
          <div className="native-table-wrap">
            <table className="native-table standings-table">
              <thead><tr><th>#</th><th>Handle</th><th>{text(lang, "分数", "Score")}</th><th>{text(lang, "罚时", "Penalty")}</th>{data?.problems.map((problem) => <th key={problem.index}>{problem.index}</th>)}</tr></thead>
              <tbody>
                {data?.rows.map((row) => {
                  const isFriend = friendSet.has(row.handle.toLowerCase());
                  return (
                    <tr key={`${row.rank}:${row.handle}`} style={isFriend ? { background: "rgba(180, 83, 9, 0.05)" } : undefined}>
                      <td className="native-rank">{row.rank}</td>
                      <td className="native-handle" style={{ fontWeight: isFriend ? 700 : undefined }}>
                        {isFriend && <span title="Followed Friend" style={{ marginRight: 4, cursor: "default" }}>⭐</span>}
                        {row.handle}
                      </td>
                      <td>{row.points}</td>
                      <td>{formatPenalty(row.penalty)}</td>
                      {row.problemResults.map((problemResult, index) => (
                        <td key={index} className={problemResult.points > 0 ? "cell-ok" : problemResult.rejectedAttemptCount > 0 ? "cell-err" : "cell-empty"}>
                          {problemResult.points > 0 ? `+${problemResult.rejectedAttemptCount || ""}` : problemResult.rejectedAttemptCount > 0 ? `-${problemResult.rejectedAttemptCount}` : "·"}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!loading && data?.rows.length === 0 && <div className="native-empty">{text(lang, "没有找到榜单记录。", "No standings rows found.")}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

export function NativeSubmissionsPage({
  contest,
  refreshTick,
  watch,
  onWatchComplete,
  onLoadIntoEditor,
}: {
  contest: Contest;
  refreshTick: number;
  watch?: SubmissionWatch | null;
  onWatchComplete?: () => void;
  onLoadIntoEditor?: (code: string, problemIndex: string, langId?: number) => void;
}) {
  const [lang] = useLang();
  const [page, setPage] = useState(1);
  const [pollTick, setPollTick] = useState(0);
  const [data, setData] = useState<SubmissionResult[] | null>(() => readNativeCache(submissionsCacheKey(contest.id, 1)));
  const [loading, setLoading] = useState(() => !readNativeCache(submissionsCacheKey(contest.id, 1)));
  const [error, setError] = useState("");
  const [selectedSubmission, setSelectedSubmission] = useState<SubmissionResult | null>(null);
  const pageSize = 50;
  const onWatchCompleteRef = useRef(onWatchComplete);
  onWatchCompleteRef.current = onWatchComplete;

  useEffect(() => {
    if (watch) setPage(1);
  }, [watch?.attemptId, watch?.contestId, watch?.problemIndex, watch?.startedAt]);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let shouldPoll = !!watch;
    const cacheKey = submissionsCacheKey(contest.id, page);
    const cached = readNativeCache<SubmissionResult[]>(cacheKey);
    if (cached) setData(cached);
    else setLoading(true);
    setError("");
    const params = new URLSearchParams({ from: String((page - 1) * pageSize + 1), count: String(pageSize) });
    if (refreshTick > 0 || watch) params.set("refresh", "1");
    fetchJson<SubmissionResult[]>(`/api/contests/${contest.id}/submissions?${params}`)
      .then((body) => {
        if (cancelled) return;
        setData(body);
        writeNativeCache(cacheKey, body);
        if (watch) {
          const current = body.find((submission) =>
            submission.contestId === watch.contestId &&
            submission.problemIndex === watch.problemIndex &&
            submission.creationTimeSeconds >= watch.startedAt - 5
          );
          if (current?.verdict && current.verdict !== "TESTING") {
            shouldPoll = false;
            onWatchCompleteRef.current?.();
          }
        }
      })
      .catch((err) => { if (!cancelled && !cached) setError(errorMessage(err)); })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        if (shouldPoll) pollTimer = setTimeout(() => setPollTick(tick => tick + 1), 3000);
      });
    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [contest.id, page, refreshTick, pollTick, watch?.attemptId, watch?.contestId, watch?.problemIndex, watch?.startedAt]);

  const isWatchedSubmission = (submission: SubmissionResult) => !!watch &&
    submission.contestId === watch.contestId &&
    submission.problemIndex === watch.problemIndex &&
    submission.creationTimeSeconds >= watch.startedAt - 5;

  return (
    <div className="container native-cf-page">
      <div className="card native-table-card">
        <header className="native-page-head">
          <div><span className="native-page-kicker">{contest.id}</span><h1>{text(lang, "我的提交", "My submissions")}</h1></div>
          <span className="native-page-note">{contest.name}</span>
        </header>
        <div className="native-toolbar native-pagination">
          <span>{text(lang, "Codeforces 查询 API", "Codeforces query API")}</span><span className="native-toolbar-spacer" />
          {watch && <span className="native-watch">{text(lang, "等待本次提交判题…", "Waiting for this verdict…")}</span>}
          <button disabled={page === 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button>
          <span>{text(lang, `第 ${page} 页`, `Page ${page}`)}</span>
          <button disabled={loading || (data?.length || 0) < pageSize} onClick={() => setPage((value) => value + 1)}>›</button>
        </div>
        {error && <div className="native-result err">{error}</div>}
        {loading && !data ? <div className="loading">{text(lang, "正在加载提交记录…", "Loading submissions…")}</div> : (
          <div className="native-table-wrap">
            <table className="native-table submissions-table">
              <thead><tr><th>ID</th><th>{text(lang, "题目", "Problem")}</th><th>{text(lang, "状态", "Verdict")}</th><th>{text(lang, "测试点", "Tests")}</th><th>{text(lang, "语言", "Language")}</th><th>{text(lang, "耗时", "Time")}</th><th>{text(lang, "内存", "Memory")}</th><th>{text(lang, "提交时间", "Submitted")}</th></tr></thead>
              <tbody>
                {data?.map((submission) => (
                  <tr key={submission.id} className={isWatchedSubmission(submission) ? "is-watched" : undefined}>
                    <td>
                      <button
                        type="button"
                        className="submission-id-btn"
                        onClick={() => setSelectedSubmission(submission)}
                        title={lang === "zh" ? "点击查看提交代码" : "View source code"}
                      >
                        {submission.id}
                      </button>
                    </td>
                    <td className="native-handle">{submission.contestId}{submission.problemIndex}</td>
                    <td><span className={`verdict-pill ${verdictTone(submission.verdict)}`} title={verdictTitle(submission.verdict)}>{verdictLabel(submission.verdict)}</span></td>
                    <td>{submission.passedTestCount}</td><td>{submission.programmingLanguage}</td><td>{submission.timeConsumedMillis} ms</td>
                    <td>{submission.memoryConsumedBytes ? `${Math.round(submission.memoryConsumedBytes / 1024)} KB` : "—"}</td>
                    <td>{new Date(submission.creationTimeSeconds * 1000).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && data?.length === 0 && <div className="native-empty">{text(lang, "这个比赛还没有提交记录。", "No submissions for this contest.")}</div>}
          </div>
        )}
      </div>

      {selectedSubmission && (
        <SubmissionViewerModal
          submission={selectedSubmission}
          onClose={() => setSelectedSubmission(null)}
          onLoadIntoEditor={onLoadIntoEditor}
        />
      )}
    </div>
  );
}

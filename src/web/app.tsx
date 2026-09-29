/** @jsxImportSource react */
import { useEffect, useRef, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import type { Contest } from "../api";
import type { AppConfig, BottomTab, CfFrameHandle, CfTabsMode, NavState, Route } from "./shared";
import { readStoredCfTabsMode, storeCfTabsMode, isElectronApp, mainReturnRoute, sameRoute, backRoute } from "./shared";
import { contestSubmitUrl, isContestSubmissionResultUrl, isContestSubmitFormUrl } from "./submission-navigation";
import { useHistoryStack } from "./hooks";
import { useLang } from "./i18n";
import { Topbar, BottomBar, PersistentCfFrame } from "./chrome";
import {
  applyColorTheme, applyTrTheme, applyAllFonts, preferMicrosoftGeorgiaIfUnset,
  readColorTheme, readTrTheme,
} from "./themes";
import { ContestsPage } from "./pages/ContestsPage";
import { ProblemsPage } from "./pages/ProblemsPage";
import { ProblemPage } from "./pages/ProblemPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatsPage } from "./pages/StatsPage";
import { FriendsPage } from "./pages/FriendsPage";
import {
  CfSubmitUnsupported,
  NativeStandingsPage,
  NativeSubmissionsPage,
  NativeSubmitPage,
  type NativeSubmitSeed,
  type SubmissionWatch,
} from "./pages/NativeCfTabs";
import {
  HOST_ZOOM_STORAGE_KEY,
  clampZoom,
  readStoredZoom,
  writeStoredZoom,
} from "./zoom";

declare global {
  interface Window {
    cfapp?: {
      logoutCf: () => Promise<{ ok: boolean; error?: string }>;
      syncLogin?: () => Promise<{ ok: boolean; error?: string }>;
      onLoginChanged?: (cb: () => void) => () => void;
      printToPdf?: () => Promise<{ ok: boolean; base64?: string; error?: string }>;
      previewPdf?: (payload: { base64: string; defaultName: string }) => Promise<{ ok: boolean; error?: string }>;
      copyImage?: (payload: { base64: string }) => Promise<{ ok: boolean; error?: string }>;
      openExport?: (payload: { base64: string; filename?: string; defaultName?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
      saveExport?: (payload: { base64: string; defaultName?: string; filename?: string; filters?: { name: string; extensions: string[] }[] }) => Promise<{ ok: boolean; path?: string; error?: string; canceled?: boolean }>;
    };
  }
}

// ----- root -----
// A single history entry: which app page is shown, plus which CF tab (if any)
// is overlaid on top of it. Back/forward walk this combined stack so tab
// switches (Submit/Standings/…) are part of the same history as page nav.
// NavState / BottomTab live in ./shared so the nav helpers there stay testable.

type NativeSubmissionAttempt = {
  id: number;
  contestId: number;
  problemIndex: string;
  frameArmed: boolean;
  dispatchedAt: number | null;
};

// Host-window zoom bounds (the whole main app scales via document.body.zoom).
// The top/bottom bars live inside <body>, so they scale with body.zoom too.
// We keep them zoom-aware but clamp their *effective* zoom to this tighter
// range: past these bounds the bars either eat the window (too big) or get
// cramped (too small) while content keeps zooming freely. A counter-zoom on
// the bars makes body.zoom × bar.zoom land inside [BAR_ZOOM_MIN, BAR_ZOOM_MAX].
const BAR_ZOOM_MIN = 0.85;
const BAR_ZOOM_MAX = 1.3;

// Apply a host zoom factor to the body and counter-zoom the chrome bars so
// their effective scale stays within the clamp. Returns the applied factor.
function applyHostZoom(next: number, persist = true): number {
  const z = clampZoom(next);
  document.documentElement.style.setProperty("--cfapp-host-zoom", String(z));
  document.body.style.zoom = String(z);
  const clamped = Math.max(BAR_ZOOM_MIN, Math.min(BAR_ZOOM_MAX, z));
  const counter = String(clamped / z);
  document.documentElement.style.setProperty("--cfapp-chrome-zoom", counter);
  for (const sel of [".topbar", ".tabbar"]) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) el.style.zoom = counter;
  }
  // Never apply CSS zoom to the CF <webview> guests — their content zoom is
  // driven independently via setZoomFactor, and a CSS zoom on the host element
  // breaks the guest's Ctrl+wheel / Ctrl-+/- zoom. Clear any stale value.
  for (const wv of Array.from(document.querySelectorAll<HTMLElement>("webview"))) {
    if (wv.style.zoom) wv.style.zoom = "";
  }
  if (persist) writeStoredZoom(HOST_ZOOM_STORAGE_KEY, z);
  return z;
}

function currentHostZoom(): number {
  const current = Number(document.body.style.zoom);
  return Number.isFinite(current) && current > 0
    ? clampZoom(current)
    : readStoredZoom(HOST_ZOOM_STORAGE_KEY);
}

function App() {
  const [lang] = useLang();
  // Clear leftover export/print chrome classes (e.g. if a prior export was
  // interrupted mid-flight and never hit its finally restore).
  useEffect(() => {
    document.documentElement.classList.remove("cfapp-exporting", "cfapp-printing");
  }, []);

  const hist = useHistoryStack<NavState>({ page: { kind: "contests" }, tab: null });
  const route = hist.route.page;
  const activeTab = hist.route.tab;
  // Push a new page (clears any active tab). Used by all in-app navigation.
  const goPage = (page: Route) => {
    if (sameRoute(route, page) && activeTab === null) return;
    const isCurrentOverlay = route.kind === "settings" || route.kind === "stats" || route.kind === "friends";
    const isNextOverlay = page.kind === "settings" || page.kind === "stats" || page.kind === "friends";
    if (isCurrentOverlay && isNextOverlay) {
      hist.replace({ page, tab: null });
    } else {
      hist.push({ page, tab: null });
    }
  };
  // Step UP one level (topbar ‹). Like goPage it clears the tab, but it preserves
  // the forward stack so the paired › can walk back down — see useHistoryStack.up.
  const goUp = (page: Route) => hist.up({ page, tab: null });
  // Overlay a CF tab on the current page (keeps the page mounted underneath).
  const goTab = (tab: BottomTab) => {
    if (activeTab !== null) {
      hist.replace({ page: route, tab });
    } else {
      hist.push({ page: route, tab });
    }
  };
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("cfapp:theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {}
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [cfTabsMode, setCfTabsMode] = useState<CfTabsMode>(() => readStoredCfTabsMode() ?? "webview");
  useEffect(() => {
    const storedMode = readStoredCfTabsMode();
    fetch("/api/config")
      .then((response) => response.json())
      .then((config: AppConfig) => {
        const serverMode: CfTabsMode = config.cfTabsMode === "api" ? "api" : "webview";
        const mode = storedMode ?? serverMode;
        setCfTabsMode(mode);
        storeCfTabsMode(mode);
        if (storedMode && config.cfTabsMode !== storedMode) {
          void fetch("/api/config", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...config, cfTabsMode: storedMode }),
          });
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("cfapp:theme", theme); } catch {}
  }, [theme]);

  // Restore the translation-annotation palette + color palette on mount.
  // amber (default) leaves no attribute so the :root fallback colors win.
  useEffect(() => {
    applyTrTheme(readTrTheme());
    applyColorTheme(readColorTheme());
    applyAllFonts();
    // Prefer local Microsoft Georgia for statement when the user has never
    // set a statement font and the custom library already has it (seeded from
    // Proton/Wine/msttcorefonts on server start).
    void fetch("/api/fonts/custom")
      .then((r) => r.json())
      .then((j) => {
        const families: string[] = Array.isArray(j?.fonts)
          ? j.fonts.map((f: any) => String(f.family || "")).filter(Boolean)
          : [];
        const ms = String(j?.msGeorgiaFamily || "Microsoft Georgia");
        preferMicrosoftGeorgiaIfUnset(ms, families);
      })
      .catch(() => {});
  }, []);


  // CF context — drives default URLs for the bottom-bar tabs. Tracks the
  // most recently visited contest/problem so Submit/Standings/My subs know
  // where to go even after the user navigates back to the contest list.
  const [ctxContest, setCtxContest] = useState<Contest | null>(null);
  const [ctxProblemIndex, setCtxProblemIndex] = useState<string | null>(null);
  useEffect(() => {
    if (route.kind === "problems" || route.kind === "problem") setCtxContest(route.contest);
    if (route.kind === "problem") setCtxProblemIndex(route.problem.index);
    else if (route.kind === "problems") setCtxProblemIndex(null);
  }, [route]);

  // Bottom-bar tabs — each is an independent persistent webview. `url` stays
  // null until the user first activates the tab, at which point we lazily
  // mount it. `reloadKey` bumping forces a remount (= navigate that webview
  // to its url again, used by Submit-from-editor). Which tab is active is
  // derived from the history stack (hist.route.tab), not stored separately.
  const [submitUrl, setSubmitUrl] = useState<string | null>(null);
  const [submitKey, setSubmitKey] = useState(0);
  const [standingsUrl, setStandingsUrl] = useState<string | null>(null);
  const [standingsKey, setStandingsKey] = useState(0);
  const [mysubsUrl, setMysubsUrl] = useState<string | null>(null);
  const [mysubsKey, setMysubsKey] = useState(0);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [loginKey, setLoginKey] = useState(0);
  const [nativeSubmitSeed, setNativeSubmitSeed] = useState<NativeSubmitSeed | null>(null);
  const [nativeSubmitBrowserOpen, setNativeSubmitBrowserOpen] = useState(false);
  const [nativeSubmitFrameReady, setNativeSubmitFrameReady] = useState(false);
  const [nativeSubmitMounted, setNativeSubmitMounted] = useState(false);
  const [nativeStandingsMounted, setNativeStandingsMounted] = useState(false);
  const [nativeMysubsMounted, setNativeMysubsMounted] = useState(false);
  const [pendingSubmissionWatch, setPendingSubmissionWatch] = useState<SubmissionWatch | null>(null);
  const [nativeStandingsHomeKey, setNativeStandingsHomeKey] = useState(0);
  const [nativeMysubsHomeKey, setNativeMysubsHomeKey] = useState(0);
  const nativeSubmitNonce = useRef(0);
  const nativeSubmitAttemptNonce = useRef(0);
  const nativeSubmitAttempt = useRef<NativeSubmissionAttempt | null>(null);
  const nativeSubmitCompleting = useRef(false);
  useEffect(() => {
    // A seed is only for the one transition from the problem editor. Once the
    // user leaves Submit, re-opening it must load the latest autosaved draft,
    // not the older code snapshot that originally opened the tab.
    if (activeTab !== "submit") {
      setNativeSubmitSeed(null);
      if (nativeSubmitBrowserOpen) cancelNativeVerification();
    }
  }, [activeTab, nativeSubmitBrowserOpen]);

  // Keep native CF query pages alive after first open so tab switches don't
  // throw away their loaded tables. History back into a tab also remounts.
  useEffect(() => {
    if (cfTabsMode !== "api" || !ctxContest || !activeTab) return;
    if (activeTab === "submit") setNativeSubmitMounted(true);
    if (activeTab === "standings") setNativeStandingsMounted(true);
    if (activeTab === "mysubs") setNativeMysubsMounted(true);
  }, [activeTab, cfTabsMode, ctxContest]);

  // Initial URL each tab snaps to when its Home button is hit. Recomputed
  // every render from the live CF context.
  const tabHome = (tab: Exclude<BottomTab, "login">): string | null => {
    if (!ctxContest) return null;
    if (tab === "submit") return contestSubmitUrl(ctxContest.id, ctxProblemIndex);
    if (tab === "standings") return `https://codeforces.com/contest/${ctxContest.id}/standings`;
    if (tab === "mysubs")    return `https://codeforces.com/contest/${ctxContest.id}/my`;
    return null;
  };

  // Pending code injection: when ProblemPage's Submit fires, we stash the
  // code here; once the submit-tab webview signals dom-ready, we paste it.
  const pendingInject = useRef<{ code: string; problemIndex: string; langId?: number; autoSubmit?: boolean; attemptId?: number } | null>(null);

  // Per-tab webview handles. Used by the topbar nav buttons to drive
  // back/forward/reload of whichever tab is active.
  const submitFrame = useRef<CfFrameHandle>(null);
  const standingsFrame = useRef<CfFrameHandle>(null);
  const mysubsFrame = useRef<CfFrameHandle>(null);
  const loginFrame = useRef<CfFrameHandle>(null);
  const activeFrame = (): CfFrameHandle | null => {
    if (activeTab === "submit" && (cfTabsMode === "webview" || nativeSubmitBrowserOpen)) return submitFrame.current;
    if (cfTabsMode === "webview" && activeTab === "standings") return standingsFrame.current;
    if (cfTabsMode === "webview" && activeTab === "mysubs") return mysubsFrame.current;
    if (activeTab === "login") return loginFrame.current;
    return null;
  };
  // Mirror activeFrame into a ref on every render so the zoom key/wheel
  // handler (subscribed once, below) always sees the current tab without
  // re-subscribing. Previously the effect had NO dependency array, which
  // re-bound three listeners on every render — a slow leak.
  const activeFrameRef = useRef<CfFrameHandle | null>(null);
  activeFrameRef.current = activeFrame();

  // navTick bumps every time a webview fires did-navigate, just to force a
  // re-render so the back/forward button enabled state stays current.
  const [navTick, setNavTick] = useState(0);
  const onNavStateChange = useCallback(() => setNavTick(t => t + 1), []);
  const onWatchComplete = useCallback(() => setPendingSubmissionWatch(null), []);

  // Inject pending code once the submit tab finishes loading the CF page.
  useEffect(() => {
    if (!pendingInject.current) return;
    if (activeTab !== "submit") return;
    if (cfTabsMode === "api" && !nativeSubmitBrowserOpen) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = async () => {
      if (cancelled) return;
      const p = pendingInject.current;
      if (!p) return;
      const injected = await submitFrame.current?.injectCode(p.code, p.problemIndex, p.langId, p.autoSubmit, p.attemptId);
      if (cancelled) return;
      if (injected) {
        if (p.autoSubmit) {
          const current = nativeSubmitAttempt.current;
          if (!current || current.id !== p.attemptId || pendingInject.current !== p) return;
          current.frameArmed = true;
          setNativeSubmitFrameReady(true);
        }
        // Keep native auto-submit payload until the navigation reaches the
        // status page. CF may reload the form after Turnstile/error handling;
        // the next dom-ready must receive the code and compact layout again.
        if (!p.autoSubmit && pendingInject.current === p) pendingInject.current = null;
        return;
      }
      // A Turnstile/login page may precede the real form. Keep the payload
      // until a later navigation or hydration exposes CF's editor.
      timer = setTimeout(attempt, 750);
    };
    timer = setTimeout(attempt, 500);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeTab, cfTabsMode, navTick, submitKey, nativeSubmitBrowserOpen]);

  const onSwitchTab = (tab: BottomTab) => {
    if (tab !== "login" && !ctxContest) return;
    if (cfTabsMode === "api" && tab === "submit") setNativeSubmitMounted(true);
    if (cfTabsMode === "api" && tab === "standings") setNativeStandingsMounted(true);
    if (cfTabsMode === "api" && tab === "mysubs") setNativeMysubsMounted(true);
    if (cfTabsMode === "webview" && tab === "submit" && !submitUrl) {
      setSubmitUrl(contestSubmitUrl(ctxContest!.id, ctxProblemIndex));
    }
    if (cfTabsMode === "webview" && tab === "standings" && !standingsUrl) {
      setStandingsUrl(`https://codeforces.com/contest/${ctxContest!.id}/standings`);
    }
    if (cfTabsMode === "webview" && tab === "mysubs" && !mysubsUrl) {
      setMysubsUrl(`https://codeforces.com/contest/${ctxContest!.id}/my`);
    }
    if (tab === "login" && !loginUrl) {
      setLoginUrl("https://codeforces.com/enter");
    }
    goTab(tab);
  };
  // Editor's Submit button: force-navigate the Submit tab to this URL and
  // switch to it. Also stash the code so the submit page's editor gets it
  // once it finishes loading.
  const cancelNativeVerification = (discardWatch = false) => {
    const attempt = nativeSubmitAttempt.current;
    const wasDispatched = attempt?.dispatchedAt != null;
    nativeSubmitAttempt.current = null;
    if (pendingInject.current?.autoSubmit) pendingInject.current = null;
    setNativeSubmitBrowserOpen(false);
    setNativeSubmitFrameReady(false);
    // Once the real click was dispatched, closing the verifier cannot cancel
    // the server-side submission. Keep its watcher alive in the mounted native
    // My-submissions page. A replacement attempt/logout explicitly discards it.
    if (discardWatch || !wasDispatched) setPendingSubmissionWatch(null);
    else setNativeMysubsMounted(true);
  };

  const openNativeVerification = (code: string, problemIndex: string, langId: number) => {
    if (!ctxContest || !isElectronApp) return;
    cancelNativeVerification(true);
    const attemptId = ++nativeSubmitAttemptNonce.current;
    nativeSubmitAttempt.current = {
      id: attemptId,
      contestId: ctxContest.id,
      problemIndex,
      frameArmed: false,
      dispatchedAt: null,
    };
    nativeSubmitCompleting.current = false;
    pendingInject.current = { code, problemIndex, langId, autoSubmit: true, attemptId };
    setSubmitUrl(contestSubmitUrl(ctxContest.id, problemIndex));
    setSubmitKey(key => key + 1);
    setNativeSubmitBrowserOpen(true);
  };
  const onOpenSubmitTab = (url: string, code: string, problemIndex: string, langId?: number) => {
    if (cfTabsMode === "api") {
      if (!ctxContest) return;
      setNativeSubmitSeed({
        nonce: ++nativeSubmitNonce.current,
        contestId: ctxContest.id,
        problemIndex,
        code,
        languageId: langId,
      });
      setNativeSubmitMounted(true);
      // Browser builds cannot satisfy CF's domain-bound Turnstile. Still open
      // the native Submit page so its explicit unsupported notice is visible,
      // but never mount/arm the verification iframe.
      if (isElectronApp) openNativeVerification(code, problemIndex, langId ?? 89);
      goTab("submit");
      return;
    }
    // In the browser build (webview mode, non-Electron) the submit frame is
    // never rendered — CfSubmitUnsupported takes its place — so submitFrame.current
    // stays null. Arming pendingInject there would make the inject effect reschedule
    // its 750ms attempt() forever against a null frame. Only arm it when a real
    // frame will mount (Electron).
    pendingInject.current = isElectronApp ? { code, problemIndex, langId } : null;
    if (submitUrl) {
      // Tab already mounted — load the new URL into the existing webview so
      // we keep the partition's network state warm.
      submitFrame.current?.loadURL(url);
      setSubmitUrl(url);
    } else {
      setSubmitUrl(url);
      setSubmitKey(k => k + 1);
    }
    goTab("submit");
  };
  const onContinueNativeSubmit = (code: string, problemIndex: string, langId: number) => {
    openNativeVerification(code, problemIndex, langId);
  };
  // Login button (AuthIndicator) — open CF login in its own persistent
  // webview, sharing the partition so the cookie immediately applies to
  // the other three tabs.
  const onOpenLogin = () => {
    // Purge stale cf_clearance from the webview before navigating to
    // login — a revoked clearance causes 403 redirect loops that block
    // the login page entirely.
    try {
      const wv = loginFrame.current?.getWebview();
      if (wv) {
        const ses = wv.getWebContents?.()?.session;
        if (ses) {
          ses.cookies.get({ name: "cf_clearance" }).then((cs: any[]) => {
            for (const c of cs) {
              const host = (c.domain || "").replace(/^\./, "");
              if (host) ses.cookies.remove(`https://${host}${c.path || "/"}`, c.name);
            }
          }).catch(() => {});
        }
      }
    } catch {}
    if (!loginUrl) {
      setLoginUrl("https://codeforces.com/enter");
    } else {
      // Force a remount so a stale login page (e.g. one that already redirected
      // away after a previous successful login) snaps back to /enter.
      loginFrame.current?.loadURL("https://codeforces.com/enter");
    }
    goTab("login");
  };
  // Logout — wipe Chromium partition cookies via Electron IPC and tell the
  // server to forget its on-disk cookie file. Then bump the main-app refresh
  // tick so AC markers etc. reset, and close any open CF tabs to avoid them
  // showing a stale logged-in view.
  const onLogout = async () => {
    try { await window.cfapp?.logoutCf(); } catch {}
    try { await fetch("/api/auth/logout", { method: "POST" }); } catch {}
    cancelNativeVerification(true);
    setSubmitUrl(null); setStandingsUrl(null); setMysubsUrl(null); setLoginUrl(null); setNativeSubmitSeed(null);
    setNativeSubmitMounted(false); setNativeStandingsMounted(false); setNativeMysubsMounted(false);
    setNativeStandingsHomeKey(0); setNativeMysubsHomeKey(0);
    hist.reset({ page: { kind: "contests" }, tab: null });
    setMainRefreshTick(t => t + 1);
  };

  // Main-app refresh: bumping this tick re-fetches whichever data the active
  // page is showing (contests / problems / my-status / statement). The
  // ProblemPage's draft / editor state is unaffected — those aren't driven
  // by useFetchJSON.
  const [mainRefreshTick, setMainRefreshTick] = useState(0);
  const onSubmitDispatched = useCallback((event: { attemptId: number; receivedAt: number }) => {
    if (cfTabsMode !== "api" || !isElectronApp || !nativeSubmitBrowserOpen) return;
    const attempt = nativeSubmitAttempt.current;
    if (!attempt || attempt.id !== event.attemptId || attempt.dispatchedAt !== null) return;
    try {
      const frame = submitFrame.current?.getWebview();
      const url = frame?.getURL?.() || frame?.contentWindow?.location?.href || "";
      if (!isContestSubmitFormUrl(url, attempt.contestId, window.location.origin)) return;
    } catch { return; }
    attempt.dispatchedAt = event.receivedAt;
    setPendingSubmissionWatch({
      attemptId: attempt.id,
      contestId: attempt.contestId,
      problemIndex: attempt.problemIndex,
      startedAt: Math.floor(event.receivedAt / 1000),
    });
  }, [cfTabsMode, nativeSubmitBrowserOpen]);

  const finishNativeSubmission = (attemptId: number) => {
    const attempt = nativeSubmitAttempt.current;
    if (!attempt || attempt.id !== attemptId || nativeSubmitCompleting.current) return;
    nativeSubmitCompleting.current = true;
    nativeSubmitAttempt.current = null;
    pendingInject.current = null;
    setNativeSubmitBrowserOpen(false);
    setNativeSubmitFrameReady(false);
    setMainRefreshTick(tick => tick + 1);
    setNativeMysubsMounted(true);
    goTab("mysubs");
  };
  const maybeFinishNativeSubmission = (url: string) => {
    if (cfTabsMode !== "api" || !isElectronApp || !nativeSubmitBrowserOpen) return;
    const attempt = nativeSubmitAttempt.current;
    if (!attempt || !attempt.frameArmed || attempt.dispatchedAt === null) return;
    if (isContestSubmissionResultUrl(url, attempt.contestId, window.location.origin)) {
      finishNativeSubmission(attempt.id);
    }
  };
  const onSubmitFrameUrlChange = (url: string) => {
    if (!nativeSubmitBrowserOpen) return;
    maybeFinishNativeSubmission(url);
    const attempt = nativeSubmitAttempt.current;
    if (!attempt) return;
    // Returning to the form after a dispatch means Turnstile/CF validation did
    // not complete. Re-arm this generation and wait for a fresh real click.
    if (isContestSubmitFormUrl(url, attempt.contestId, window.location.origin)) {
      attempt.frameArmed = false;
      attempt.dispatchedAt = null;
      setNativeSubmitFrameReady(false);
      setPendingSubmissionWatch(null);
    }
  };
  useEffect(() => {
    if (!nativeSubmitBrowserOpen) return;
    const timer = setInterval(() => {
      try {
        const frame = submitFrame.current?.getWebview();
        const url = frame?.getURL?.() || frame?.contentWindow?.location?.href || "";
        maybeFinishNativeSubmission(url);
      } catch {}
    }, 250);
    return () => clearInterval(timer);
  }, [nativeSubmitBrowserOpen, cfTabsMode]);

  const onNavigateProblems = () => {
    if (route.kind === "problem") {
      goPage({ kind: "problems", contest: route.contest });
    } else if (ctxContest) {
      goPage({ kind: "problems", contest: ctxContest });
    }
  };

  const contentLabel = route.kind === "problem"
    ? (lang === "zh" ? "题面" : "Problem")
    : route.kind === "problems"
    ? (lang === "zh" ? "题目列表" : "Problems")
    : (lang === "zh" ? "比赛" : "Contests");

  // Topbar Back (‹):
  // 1. If a tab or overlay is open, back closes it and restores previous view.
  // 2. If the user navigated here via history stack, hist.back() walks backwards.
  // 3. Fallback to structural upRoute when history is empty.
  const backTarget = backRoute(hist.route, hist.past);
  const onTopBack = () => {
    if (activeTab) {
      hist.replace({ page: route, tab: null });
      return;
    }
    if (backTarget) {
      goUp(backTarget);
      return;
    }
    if (hist.past.length > 0) {
      hist.back();
    }
  };
  const onTopForward = () => hist.forward();
  const onTopRefresh = () => {
    const f = activeFrame();
    if (f) { f.reload(); return; }
    // Main-app refresh re-fetches the active page's data via useFetchJSON's
    // refresh-tick. The route itself doesn't change, so the user stays on
    // whatever problem / contest / settings page they were looking at.
    setMainRefreshTick(t => t + 1);
  };
  const onTopHome = () => {
    if (!activeTab) {
      // ⌂ jumps straight home to the contest list, regardless of depth.
      if (route.kind !== "contests") goPage({ kind: "contests" });
      return;
    }
    // Each tab's Home = its initial URL.
    if (activeTab === "login") {
      loginFrame.current?.loadURL("https://codeforces.com/enter");
      return;
    }
    if (cfTabsMode === "api") {
      // Submit is already its own root page. The two paginated query views use
      // remounting as their Home action so page/filter state returns to default.
      if (activeTab === "submit" && nativeSubmitBrowserOpen) {
        cancelNativeVerification();
      } else if (activeTab === "standings") {
        setNativeStandingsHomeKey(key => key + 1);
      } else if (activeTab === "mysubs") {
        setNativeMysubsHomeKey(key => key + 1);
      }
      return;
    }
    const home = tabHome(activeTab);
    if (!home) return;
    const f = activeFrame();
    if (f) f.loadURL(home);
    if (activeTab === "submit") setSubmitUrl(home);
    if (activeTab === "standings") setStandingsUrl(home);
    if (activeTab === "mysubs") setMysubsUrl(home);
  };

  // Bottom "Main" / Content navigation:
  // - If an overlay (Stats, Friends, Settings) or CF tab is active, return to last reading content.
  // - If already on a content page, scroll to top smoothly rather than navigating away.
  const onMain = () => {
    if (activeTab) {
      hist.replace({ page: route, tab: null });
      return;
    }
    if (route.kind === "friends" || route.kind === "stats" || route.kind === "settings") {
      const target = mainReturnRoute(hist.route, hist.past);
      goPage(target);
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Re-assert the bar clamp whenever the app re-renders (the chrome bars are
  // recreated by React, which drops our imperative counter-zoom). Cheap: reads
  // the current body zoom and re-applies the same value through the clamp.
  useEffect(() => { applyHostZoom(currentHostZoom(), false); });

  // Ctrl+Wheel / Ctrl+0/+/- zoom for the host window. When a webview tab is
  // active the zoom is delegated to the webview handle (guest-side shim
  // handles Ctrl+wheel inside the guest process). The host-level handler
  // covers the main React app and also provides a fallback.
  // Subscribed ONCE ([] deps); it reads the live active tab via
  // activeFrameRef so we don't re-bind listeners on every render.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const f = activeFrameRef.current;
      if (f) {
        if (e.deltaY < 0) f.zoomIn(); else f.zoomOut();
      } else {
        const cur = currentHostZoom();
        applyHostZoom(e.deltaY < 0 ? cur * 1.1 : cur / 1.1);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const f = activeFrameRef.current;
      if (e.key === "=" || e.key === "+") { e.preventDefault(); if (f) f.zoomIn(); else applyHostZoom(currentHostZoom() * 1.1); }
      if (e.key === "-") { e.preventDefault(); if (f) f.zoomOut(); else applyHostZoom(currentHostZoom() / 1.1); }
      if (e.key === "0") { e.preventDefault(); if (f) f.zoomReset(); else applyHostZoom(1); }
    };
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  // Back (‹) is enabled whenever backRoute() found a level to go up to (an open
  // tab / overlay to close, or a page above the contest list). Forward reflects
  // the raw app-history forward stack.
  const canBack = hist.canBack || backTarget !== null;
  const canForward = hist.canForward;
  // Touch navTick so the refresh button's active-webview state stays current.
  void navTick;

  return (
    <>
      <Topbar
        route={route}
        activeTab={activeTab}
        canBack={canBack}
        canForward={canForward}
        onBack={onTopBack}
        onForward={onTopForward}
        onHome={onTopHome}
        onRefresh={onTopRefresh}
        onSettings={() => goPage({ kind: "settings" })}
        onNavigateProblems={onNavigateProblems}
        theme={theme}
        onToggleTheme={() => setTheme(t => t === "dark" ? "light" : "dark")}
        onOpenLogin={onOpenLogin}
        onLogout={onLogout}
      />
      {/* Main app — kept mounted, hidden when a CF tab is active so its
          state (scroll, draft, highlights, selection) survives switching. */}
      <div style={{ display: activeTab ? "none" : "block" }}>
        {route.kind === "contests" && <ContestsPage refreshTick={mainRefreshTick} onPick={c => goPage({ kind: "problems", contest: c })} />}
        {route.kind === "problems" && <ProblemsPage refreshTick={mainRefreshTick} contest={route.contest}
          onPick={p => goPage({ kind: "problem", contest: route.contest, problem: p })} />}
        {route.kind === "problem" && (
          <ProblemPage
            refreshTick={mainRefreshTick}
            contest={route.contest}
            problem={route.problem}
            onOpenSubmitTab={onOpenSubmitTab}
            submitMode={cfTabsMode}
            onBackToProblems={() => goPage({ kind: "problems", contest: route.contest })}
          />
        )}
        {route.kind === "settings" && <SettingsPage theme={theme} onToggleTheme={() => setTheme(t => t === "dark" ? "light" : "dark")} onConfigChange={config => {
          storeCfTabsMode(config.cfTabsMode);
          setCfTabsMode(config.cfTabsMode);
        }} />}
        {route.kind === "stats" && <StatsPage refreshTick={mainRefreshTick} />}
        {route.kind === "friends" && (
          <FriendsPage
            refreshTick={mainRefreshTick}
            onPickProblem={(contestId, problemIndex, problemName) => {
              goPage({
                kind: "problem",
                contest: {
                  id: contestId,
                  name: `Contest ${contestId}`,
                  phase: "FINISHED",
                  durationSeconds: 7200,
                  startTimeSeconds: 0,
                  type: "CF",
                },
                problem: {
                  contestId,
                  index: problemIndex,
                  name: problemName || problemIndex,
                  type: "PROGRAMMING",
                  points: 500,
                  tags: [],
                  rating: 1200,
                },
              });
            }}
          />

        )}
      </div>

      {cfTabsMode === "api" && ctxContest && nativeSubmitMounted && (
        <div style={{ display: activeTab === "submit" ? "block" : "none" }}>
          <NativeSubmitPage
            key={ctxContest.id}
            contest={ctxContest}
            initialProblemIndex={ctxProblemIndex}
            seed={nativeSubmitSeed}
            onContinueInBrowser={onContinueNativeSubmit}
            verificationPanel={nativeSubmitBrowserOpen ? (
              <div className="native-submit-verifier-backdrop" role="presentation">
                <section className="native-submit-verifier" role="dialog" aria-modal="true" aria-label={lang === "en" ? "Codeforces verification" : "Codeforces 验证"}>
                  <header>
                    <span>{lang === "en" ? "Codeforces verification" : "Codeforces 验证"}</span>
                    <button onClick={() => cancelNativeVerification()} title={lang === "en" ? "Close verification" : "关闭验证"} aria-label={lang === "en" ? "Close verification" : "关闭验证"}>×</button>
                  </header>
                  <div className="native-submit-verifier-frame is-ready" aria-busy={!nativeSubmitFrameReady}>
                    <PersistentCfFrame ref={submitFrame} url={submitUrl} active={true} embedded={true} reloadKey={submitKey} zoomStorageId="submit" onNavStateChange={onNavStateChange} onUrlChange={onSubmitFrameUrlChange} onSubmitDispatched={onSubmitDispatched} />
                  </div>
                </section>
              </div>
            ) : undefined}
          />
        </div>
      )}
      {cfTabsMode === "api" && ctxContest && nativeStandingsMounted && (
        <div style={{ display: activeTab === "standings" ? "block" : "none" }}>
          <NativeStandingsPage key={`standings:${ctxContest.id}:${nativeStandingsHomeKey}`} contest={ctxContest} refreshTick={mainRefreshTick} />
        </div>
      )}
      {cfTabsMode === "api" && ctxContest && nativeMysubsMounted && (
        <div style={{ display: activeTab === "mysubs" ? "block" : "none" }}>
          <NativeSubmissionsPage
            key={`mysubs:${ctxContest.id}:${nativeMysubsHomeKey}`}
            contest={ctxContest}
            refreshTick={mainRefreshTick}
            watch={pendingSubmissionWatch?.contestId === ctxContest.id ? pendingSubmissionWatch : null}
            onWatchComplete={onWatchComplete}
            onLoadIntoEditor={(code, problemIndex, langId) => {
              const currentLang = langId || 89;
              fetch(`/api/draft/${ctxContest.id}/${problemIndex}?lang=${currentLang}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code }),
              }).catch(() => {});
              goPage({
                kind: "problem",
                contest: ctxContest,
                problem: {
                  contestId: ctxContest.id,
                  index: problemIndex,
                  name: `${ctxContest.id}${problemIndex}`,
                  type: "PROGRAMMING",
                  points: 500,
                  tags: [],
                  rating: 1200,
                },
              });
            }}
          />
        </div>
      )}
      {/* All four CF webviews are conditionally mounted but never unmounted
          once shown — switching tabs just toggles display:none. */}
      {cfTabsMode === "webview" && (isElectronApp ? (
        <PersistentCfFrame ref={submitFrame} url={submitUrl} active={activeTab === "submit"} reloadKey={submitKey} zoomStorageId="submit" onNavStateChange={onNavStateChange} />
      ) : activeTab === "submit" && (
        /* The browser build reaches CF through the /cf/ proxy, so the embedded
           submit page can render but its Turnstile widget can never validate
           (sitekey is bound to codeforces.com). Showing the explanation beats
           showing a form that silently refuses to go through. Standings and
           mysubs below are read-only and keep working. */
        <div className="container native-cf-page">
          <div className="card native-submit"><CfSubmitUnsupported /></div>
        </div>
      ))}
      <PersistentCfFrame ref={standingsFrame} url={standingsUrl} active={cfTabsMode === "webview" && activeTab === "standings"} reloadKey={standingsKey} zoomStorageId="standings" onNavStateChange={onNavStateChange} />
      <PersistentCfFrame ref={mysubsFrame}    url={mysubsUrl}    active={cfTabsMode === "webview" && activeTab === "mysubs"}    reloadKey={mysubsKey}    zoomStorageId="mysubs" onNavStateChange={onNavStateChange} />
      <PersistentCfFrame ref={loginFrame}     url={loginUrl}     active={activeTab === "login"}     reloadKey={loginKey}     zoomStorageId="login" onNavStateChange={onNavStateChange} />

      <BottomBar
        active={activeTab}
        activeRoute={route.kind}
        hasContest={!!ctxContest}
        contentLabel={contentLabel}
        onSwitch={onSwitchTab}
        onMain={onMain}
        onNavigateProblems={onNavigateProblems}
        onNavigateStats={() => goPage({ kind: "stats" })}
        onNavigateFriends={() => goPage({ kind: "friends" })}
      />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

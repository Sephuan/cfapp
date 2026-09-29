import type { Contest, Problem } from "../api";

export type Route =
  | { kind: "contests" }
  | { kind: "problems"; contest: Contest }
  | { kind: "problem"; contest: Contest; problem: Problem }
  | { kind: "settings" }
  | { kind: "stats" }
  | { kind: "friends" };

export type BottomTab = "submit" | "standings" | "mysubs" | "login";

// One entry in the app history stack: which page is shown, plus which CF tab
// (if any) is overlaid on top of it. Defined here (not app.tsx) so the nav
// helpers below can be unit-tested without importing the React root.
export type NavState = { page: Route; tab: BottomTab | null };

// A "content" page is a problem statement or a contest's problem list — the
// two things the bottom "Main" button returns you to. The contests list,
// Settings, Stats and Friends are navigation chrome, not content.
export function isContentRoute(route: Route): boolean {
  return route.kind === "problem" || route.kind === "problems";
}

// Structural route equality — used to suppress a redundant history push when
// "Main" would land on the page already shown. Object identity isn't enough
// because the contests fallback below is a fresh object each call.
export function sameRoute(a: Route, b: Route): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "problems") return a.contest.id === (b as typeof a).contest.id;
  if (a.kind === "problem") {
    const bb = b as typeof a;
    return a.contest.id === bb.contest.id && a.problem.index === bb.problem.index;
  }
  return true; // contests / settings / stats / friends — kind equality is enough
}

// Target for the bottom "Main" button. Distinct from the two topbar buttons —
// the ⌂ Home button jumps straight to the contest list, and Back (‹) steps one
// level up the page hierarchy — Main instead returns you to the content you were
// last reading: a problem statement or a contest's problem list, whichever is
// most recent (the two have equal priority). This makes leaving a Standings /
// Submit / My-subs tab drop you back on the problem or list you came from.
// `present` is the current entry; `past` is oldest→newest. Scans newest→oldest
// (present first) and returns the first content page, or the contests list when
// no content page was ever opened.
export function mainReturnRoute(present: NavState, past: NavState[]): Route {
  if (isContentRoute(present.page)) return present.page;
  for (let i = past.length - 1; i >= 0; i--) {
    if (isContentRoute(past[i]!.page)) return past[i]!.page;
  }
  return { kind: "contests" };
}

// Parent of a route in the app's page hierarchy, for the topbar Back (‹)
// button's "up one level" navigation:
//   problem  → that contest's problem list
//   problems → the contest list (home)
//   contests → null (already at the top)
//   settings / stats / friends → the contest list (home)
// Deliberately STRUCTURAL, not history-based: stepping up must never land on a
// Standings / Submit / My-subs tab the user merely passed through. Returns null
// when there is nowhere further up to go.
export function upRoute(route: Route): Route | null {
  if (route.kind === "problem") return { kind: "problems", contest: route.contest };
  if (route.kind === "contests") return null;
  return { kind: "contests" };
}

// Target for the topbar Back (‹) button. Two regimes:
//  - Overlay context — a CF tab is open (present.tab), OR the page itself is a
//    Settings / Stats / Friends overlay. Back closes the overlay and returns you to the
//    content page you opened it from: the nearest problem / problem-list in
//    history (mainReturnRoute). It NEVER lands on a Standings / Submit / My-subs
//    tab, and never structurally jumps home while a content page is still
//    reachable. Settings, Stats and Friends live here, not in upRoute, because they are
//    overlays you drop into from any depth — not rungs on the page ladder.
//  - Content hierarchy — problem / problems / contests. Back steps up exactly
//    one structural level via upRoute (problem → problems → contests → null).
// Returns null only at the very top with nowhere further up (contests, no tab).
export function backRoute(present: NavState, past: NavState[]): Route | null {
  if (present.tab || present.page.kind === "settings" || present.page.kind === "stats" || present.page.kind === "friends") {
    return mainReturnRoute(present, past);
  }
  return upRoute(present.page);
}

// True only inside the Electron shell, where preload.cjs exposes window.cfapp.
// The distinction matters well beyond feature detection for the IPC bridges:
// only the Electron build can complete a Codeforces submission, because the
// Turnstile widget's sitekey is bound to the codeforces.com domain and refuses
// to validate from a localhost iframe. See PersistentCfFrame (which picks
// <webview> vs the /cf/ proxy iframe on this flag) and the CfSubmitUnsupported
// notice in pages/NativeCfTabs.tsx.
export const isElectronApp = typeof window !== "undefined" && !!window.cfapp;

export type UserMe = {
  handle: string;
  rating: number | null;
  maxRating: number | null;
  rank: string | null;
  avatar?: string | null;
  tier:
    | "unrated" | "newbie" | "pupil" | "specialist" | "expert"
    | "candidate" | "master" | "international-master" | "grandmaster"
    | "international-grandmaster" | "legendary-grandmaster";
};

export type CfTabsMode = "webview" | "api";

const CF_TABS_MODE_STORAGE_KEY = "cfapp:cf-tabs-mode";

export function readStoredCfTabsMode(): CfTabsMode | null {
  try {
    const value = localStorage.getItem(CF_TABS_MODE_STORAGE_KEY);
    return value === "api" || value === "webview" ? value : null;
  } catch {
    return null;
  }
}

export function storeCfTabsMode(mode: CfTabsMode): void {
  try { localStorage.setItem(CF_TABS_MODE_STORAGE_KEY, mode); } catch {}
}

export type AppConfig = {
  handle: string;
  apiKey: string;
  apiSecret: string;
  password: string;
  proxy: string;
  verifySsl: boolean;
  /** Bottom tabs: CF webview pages vs native API-backed pages. */
  cfTabsMode: CfTabsMode;
  /** Opt-in "send this problem to the VSCode Codeforces Judge extension". */
  vscodeJudge: { enabled: boolean; port: number };
  ai: {
    baseUrl: string; apiKey: string; model: string; targetLang: string;
    promptTemplate: string; stream: boolean;
    autoMode: "off" | "full" | "section" | "paragraph";
    autoTrigger: "manual" | "onopen";
    rpm: number; // 滚动 60s 内最多启动次数,0=不限
    concurrency: number;
    autoCollapse: boolean;
    requestIntervalMs: number; // 相邻请求 *启动* 的最小间隔(毫秒),与 rpm 独立
  };
};

export const TIER_COLOR: Record<UserMe["tier"], string> = {
  "unrated": "#9ca3af",
  "newbie": "#9ca3af",
  "pupil": "#10b981",
  "specialist": "#06b6d4",
  "expert": "#3b82f6",
  "candidate": "#a855f7",
  "master": "#f59e0b",
  "international-master": "#f59e0b",
  "grandmaster": "#ef4444",
  "international-grandmaster": "#ef4444",
  "legendary-grandmaster": "#dc2626",
};

export type CfFrameHandle = {
  back: () => void;
  forward: () => void;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  reload: () => void;
  loadURL: (u: string) => void;
  /** Resolves true once the CF submit form/editor was found and filled. */
  injectCode: (code: string, problemIndex: string, langId?: number, autoSubmit?: boolean, attemptId?: number) => Promise<boolean>;
  setZoom: (z: number) => void;
  getZoom: () => number;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  getWebview: () => any;
  extractCode?: () => Promise<string | null>;
};

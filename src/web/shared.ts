import type { Contest, Problem } from "../api";

export type Route =
  | { kind: "contests" }
  | { kind: "problems"; contest: Contest }
  | { kind: "problem"; contest: Contest; problem: Problem }
  | { kind: "settings" }
  | { kind: "stats" };

export type BottomTab = "submit" | "standings" | "mysubs" | "login";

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
  injectCode: (code: string, problemIndex: string, langId?: number, autoSubmit?: boolean) => Promise<boolean>;
  setZoom: (z: number) => void;
  getZoom: () => number;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  getWebview: () => any;
};

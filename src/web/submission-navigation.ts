const CODEFORCES_ORIGIN = "https://codeforces.com";

function validContestId(contestId: number): boolean {
  return Number.isSafeInteger(contestId) && contestId > 0;
}

export function contestSubmitUrl(contestId: number, problemIndex?: string | null): string {
  if (!validContestId(contestId)) throw new RangeError("contestId must be a positive safe integer");
  const url = new URL(`${CODEFORCES_ORIGIN}/contest/${contestId}/submit`);
  // Codeforces' contest-scoped endpoint is stable during and after a contest.
  // Preserve the context hints used by its form so opening the persistent
  // webview directly still selects the problem the user was reading.
  if (problemIndex) {
    url.searchParams.set("contestId", String(contestId));
    url.searchParams.set("problemIndex", problemIndex);
  }
  return url.toString();
}

type ParsedCfLocation = { pathname: string };

function parseCfLocation(value: string, appOrigin?: string): ParsedCfLocation | null {
  try {
    let parsed: URL;
    if (appOrigin) {
      const app = new URL(appOrigin);
      parsed = new URL(value, app.origin);
      if (parsed.username || parsed.password) return null;
      if (parsed.origin === app.origin) {
        if (!parsed.pathname.startsWith("/cf/")) return null;
        return { pathname: parsed.pathname.slice(3) };
      }
    } else {
      parsed = new URL(value);
    }

    if (parsed.protocol !== "https:" || parsed.origin !== CODEFORCES_ORIGIN) return null;
    if (parsed.username || parsed.password) return null;
    return { pathname: parsed.pathname };
  } catch {
    return null;
  }
}

function exactContestPath(pathname: string, contestId: number, leaf: "submit" | "my"): boolean {
  if (!validContestId(contestId)) return false;
  return pathname === `/contest/${contestId}/${leaf}` || pathname === `/contest/${contestId}/${leaf}/`;
}

export function isContestSubmitFormUrl(value: string, expectedContestId: number, appOrigin?: string): boolean {
  const parsed = parseCfLocation(value, appOrigin);
  return !!parsed && exactContestPath(parsed.pathname, expectedContestId, "submit");
}

export function isContestSubmissionResultUrl(value: string, expectedContestId: number, appOrigin?: string): boolean {
  const parsed = parseCfLocation(value, appOrigin);
  return !!parsed && exactContestPath(parsed.pathname, expectedContestId, "my");
}

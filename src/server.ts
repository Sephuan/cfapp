import { existsSync, writeFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { loadConfig, saveConfig, isAuthenticated, type CFConfig } from "./config";
import {
  getContests, getContestProblems, getProblemStatementStructured,
  getStandings, getContestSubmissions,
  submitCode, LANGUAGES,
  loadCodeforcesCookieJar,
  validateCodeforcesSession,
  getMyContestStatus, scrapeMyContestStatus, getUserInfo, ratingTier,
  getUserStatus, getUserRatingHistory,
  serveAvatar,
  CookieJar,
  withNetworkOptions,
  getUsersInfo,
  getFriendsFromCf,
  jarFetchViaCurl,
  decodeEntities,
} from "./api";
import { mergeContestAc, mergeContestAcBulk, recordProblemCount, loadAcSummary, loadContestAc } from "./ac-store";
import { buildTranslateMessages } from "./api/translate-prompt";
import { buildTranslateStreamResponse } from "./api/translate-stream";
import { renderTranslationHtml } from "./api/render-translation";
import { listAiModels, testAiChat, probeAiRateLimit } from "./api/ai-probe";
import { primeFontCache, fontFile, fontsCss } from "./fonts";
import {
  listCustomFonts, addCustomFont, deleteCustomFont,
  customFontFile, importCustomFontFromPath, MS_GEORGIA_FAMILY,
} from "./custom-fonts";
import { loadDraft, saveDraft } from "./server-lib/drafts";
import { loadCachedSubmissionCode, saveCachedSubmissionCode, deleteCachedSubmissionCode } from "./server-lib/submission-cache";
import { loadFriends, addFriend, removeFriend, isFriend, importFriends, validateHandle } from "./server-lib/friends";

import { json } from "./server-lib/json";
import { sanitize } from "./server-lib/sanitize";
import { buildCompanionProblem, normalizeJudgePort, sendToJudge } from "./server-lib/vscode-judge";
import { proxyCf } from "./server-lib/cf-proxy";
import index from "./web/index.html";
import { katexAsset } from "./server-lib/katex-static";



// Mutable holder so config edits in the UI take effect without restart.
let config: CFConfig = loadConfig();
primeFontCache();

// Shared cookie jar — reloaded by /api/auth/status so the auth indicator
// reflects whatever the embedded Chromium webview has stored.
let cfJar: CookieJar = loadCodeforcesCookieJar();

// Auth cache — avoid duplicate validation during startup/login polling.
// Entries are scoped to the login-cookie fingerprint so a refreshed login
// immediately invalidates a cached failure.
let authCache: {
  ok: boolean;
  handle?: string;
  error?: string;
  verified: boolean;
  loginFingerprint: string;
  ts: number;
} | null = null;
const AUTH_CACHE_OK_MS = 10_000;
const AUTH_CACHE_FAIL_MS = 30_000;

// Resolve the handle whose solve data we should read/write. Prefers the handle
// the live cookie session identifies us as (authoritative — the user may be
// logged into a different account than config.handle), reusing the auth cache
// to avoid an extra CF round-trip. Falls back to the configured handle, then "".
async function currentHandle(): Promise<string> {
  const now = Date.now();
  cfJar = loadCodeforcesCookieJar();
  const loginFingerprint = cfJar.loginFingerprint();
  if (
    authCache &&
    authCache.loginFingerprint === loginFingerprint &&
    authCache.ok &&
    authCache.handle &&
    now - authCache.ts < AUTH_CACHE_OK_MS
  ) {
    return authCache.handle;
  }
  if (cfJar.hasLoginCookie()) {
    try {
      const r = await validateCodeforcesSession(config, cfJar);
      if (r.ok) {
        authCache = { ok: true, handle: r.handle, verified: true, loginFingerprint, ts: now };
        if (r.handle) return r.handle;
      } else if (r.error === "Saved Codeforces cookies are not logged in") {
        authCache = { ok: false, error: r.error, verified: false, loginFingerprint, ts: now };
      } else {
        const handle = authCache?.loginFingerprint === loginFingerprint
          ? authCache.handle
          : (config.handle || "").trim() || undefined;
        authCache = { ok: true, handle, error: r.error, verified: false, loginFingerprint, ts: now };
        if (handle) return handle;
      }
    } catch {}
  }
  return (config.handle || "").trim();
}


const server = Bun.serve({
  hostname: process.env.CFAPP_HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  // CF pages (standings/submissions) can be several MB and take 10+ seconds
  // when the user isn't cached. The default 10s would hang the iframe. A long
  // AI translation of a big selection can also spin (slow time-to-first-token)
  // for a while before any byte reaches the client — keep this at the Bun max
  // so the socket isn't dropped mid-translation ("long text → no result").
  idleTimeout: 255,
  routes: {
    "/": index,

    // Same-origin CF reverse proxy for the browser build (the Electron build
    // uses <webview> and never hits this). Serves codeforces.com pages from
    // our origin under /cf/ so the browser will iframe them, using the shared
    // cookie jar. See src/server-lib/cf-proxy.ts.
    "/cf/*": (req) => {
      const path = new URL(req.url).pathname.replace(/^\/cf\//, "");
      return proxyCf(req, path, cfJar, config);
    },

    
    // KaTeX CSS + fonts (same-origin). index.html prefers /vendor/katex/* over CDN.
    "/vendor/katex/*": (req) => {
      const path = new URL(req.url).pathname.replace(/^\/vendor\/katex\//, "");
      return katexAsset(path) ?? new Response("not found", { status: 404 });
    },

    "/fonts/fonts.css": () => new Response(fontsCss(), {
      // Generated at runtime from the FACES list — must NOT be strongly cached,
      // or adding a font leaves the webview serving a stale @font-face set from
      // this fixed URL (the woff2 files below are immutable and keep max-age).
      // Symptom of over-caching: new picks render as "回退" because the browser
      // never re-fetches the CSS that declares their @font-face.
      headers: { "content-type": "text/css", "cache-control": "no-cache" },
    }),
    // More specific path first — otherwise /fonts/:file steals "custom".
    "/fonts/custom/:file": (req) => {
      const f = customFontFile(req.params.file);
      if (!f) return new Response("not found", { status: 404 });
      return new Response(f.body, {
        headers: { "content-type": f.type, "cache-control": "max-age=2592000" },
      });
    },
    "/fonts/:file": (req) => {
      const f = fontFile(req.params.file);
      if (!f) return new Response("not found", { status: 404 });
      return new Response(f.body, {
        headers: { "content-type": f.type, "cache-control": "max-age=2592000" },
      });
    },

    // Custom font library (user uploads / local imports).
    "/api/fonts/custom": {
      GET: () => json({
        fonts: listCustomFonts(),
        msGeorgiaFamily: MS_GEORGIA_FAMILY,
      }),
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          // Path import (server-local absolute path).
          if (body?.path) {
            const r = importCustomFontFromPath({
              family: String(body.family || "").trim(),
              path: String(body.path),
              weight: body.weight != null ? Number(body.weight) : 400,
              style: body.style === "italic" ? "italic" : "normal",
              source: body.source ? String(body.source) : undefined,
            });
            if (!r.ok) return json({ error: r.error }, { status: 400 });
            return json({ font: r.font });
          }
          // Upload: { family, id?, faces: [{ name, dataBase64, weight, style }] }
          const family = String(body?.family || "").trim();
          const facesIn = Array.isArray(body?.faces) ? body.faces : [];
          if (!facesIn.length && body?.dataBase64) {
            facesIn.push({
              name: body.name,
              dataBase64: body.dataBase64,
              weight: body.weight,
              style: body.style,
            });
          }
          const faces = [];
          for (const f of facesIn) {
            const b64 = String(f?.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
            if (!b64) return json({ error: "Missing face data" }, { status: 400 });
            let data: Buffer;
            try {
              data = Buffer.from(b64, "base64");
            } catch {
              return json({ error: "Invalid base64" }, { status: 400 });
            }
            if (data.length > 12 * 1024 * 1024) {
              return json({ error: "Font file too large (max 12MB)" }, { status: 400 });
            }
            faces.push({
              name: f?.name ? String(f.name) : undefined,
              data,
              weight: f?.weight != null ? Number(f.weight) : 400,
              style: f?.style === "italic" ? "italic" as const : "normal" as const,
            });
          }
          const r = addCustomFont({
            family,
            id: body?.id ? String(body.id) : undefined,
            faces,
            source: body?.source ? String(body.source) : "uploaded",
          });
          if (!r.ok) return json({ error: r.error }, { status: 400 });
          return json({ font: r.font });
        } catch (e: any) {
          return json({ error: e.message }, { status: 500 });
        }
      },
    },
    "/api/fonts/custom/:id": {
      DELETE: (req) => {
        const r = deleteCustomFont(req.params.id);
        if (!r.ok) return json({ error: r.error }, { status: 404 });
        return json({ ok: true });
      },
    },

    // Avatar proxy: fetch CF avatars through the app's (proxy-aware) network
    // path and cache the bytes to disk, so they load without a VPN and survive
    // restarts. ?u=<encoded CF avatar url>. Falls back to 404 (client shows
    // initials) when the host isn't allowed or the image can't be fetched.
    "/api/avatar": async (req) => {
      const u = new URL(req.url).searchParams.get("u");
      if (!u) return new Response("missing u", { status: 400 });
      const img = await serveAvatar(config, u);
      if (!img) return new Response("not found", { status: 404 });
      return new Response(img.body, {
        headers: { "content-type": img.type, "cache-control": "max-age=2592000" },
      });
    },

    "/api/languages": () => json(LANGUAGES),

    "/api/config": {
      GET: () => json(sanitize(config)),
      PUT: async (req) => {
        const body = await req.json();
        const next: CFConfig = {
          handle: body.handle ?? config.handle,
          apiKey: body.apiKey !== undefined ? body.apiKey : config.apiKey,
          apiSecret: body.apiSecret !== undefined ? body.apiSecret : config.apiSecret,
          password: body.password !== undefined ? body.password : config.password,
          proxy: body.proxy ?? config.proxy,
          verifySsl: body.verifySsl ?? config.verifySsl,
          cfTabsMode: body.cfTabsMode === undefined
            ? config.cfTabsMode
            : body.cfTabsMode === "api" ? "api" : "webview",
          vscodeJudge: {
            enabled: body.vscodeJudge?.enabled ?? config.vscodeJudge.enabled,
            port: body.vscodeJudge?.port === undefined
              ? config.vscodeJudge.port
              : normalizeJudgePort(body.vscodeJudge.port),
          },
          ai: {
            baseUrl: body.ai?.baseUrl ?? config.ai.baseUrl,
            apiKey: body.ai?.apiKey !== undefined ? body.ai.apiKey : config.ai.apiKey,
            model: body.ai?.model ?? config.ai.model,
            // Coalesce empty → keep stored value (matches loadConfig's `||`), so
            // an accidentally-blank targetLang never persists and then flips to
            // the 中文 default on the next restart.
            targetLang: body.ai?.targetLang || config.ai.targetLang,
            // Blank template → keep stored value (Settings sends the default text
            // on reset, never an empty string, so a real edit is never lost).
            promptTemplate: body.ai?.promptTemplate || config.ai.promptTemplate,
            stream: body.ai?.stream ?? config.ai.stream,
            autoMode: body.ai?.autoMode ?? config.ai.autoMode,
            autoTrigger: body.ai?.autoTrigger ?? config.ai.autoTrigger,
            rpm: body.ai?.rpm ?? config.ai.rpm,
            concurrency: body.ai?.concurrency ?? config.ai.concurrency,
            autoCollapse: body.ai?.autoCollapse ?? config.ai.autoCollapse,
            requestIntervalMs: body.ai?.requestIntervalMs ?? config.ai.requestIntervalMs,
          },
        };
        config = next;
        saveConfig(next);
        return json(sanitize(config));
      },
    },

    // Send the open problem to the VSCode "Codeforces Judge" extension over
    // the Competitive Companion protocol. Routed through the server rather
    // than posted straight from the page: the port lives in config.json, and a
    // direct cross-port fetch surfaces every failure as one opaque TypeError —
    // we need to tell "extension isn't running" apart from a real error so the
    // button can say "open VSCode / install the extension" instead of "failed".
    "/api/vscode-import": {
      POST: async (req) => {
        if (!config.vscodeJudge.enabled) {
          return json({ code: "disabled", error: "VSCode import is disabled" }, { status: 409 });
        }
        const body = await req.json().catch(() => null);
        const contestId = Number(body?.contestId);
        const index = String(body?.index ?? "").trim();
        if (!Number.isInteger(contestId) || contestId <= 0 || !index) {
          return json({ code: "bad-request", error: "contestId and index are required" }, { status: 400 });
        }
        const problem = buildCompanionProblem(
          {
            contestId,
            index,
            title: body?.title,
            name: body?.name,
            contestName: body?.contestName,
            timeLimit: body?.timeLimit,
            memoryLimit: body?.memoryLimit,
            samples: Array.isArray(body?.samples) ? body.samples : [],
          },
          crypto.randomUUID(),
        );
        const sent = await sendToJudge(problem, config.vscodeJudge.port);
        if (!sent.ok) {
          return json({ code: sent.code, error: sent.detail, port: sent.port }, { status: 502 });
        }
        return json({ ok: true, name: problem.name, tests: problem.tests.length, port: sent.port });
      },
    },

    "/api/contests": async (req) => {
      try {
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        return json(await getContests(config, force));
      }
      catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/contests/:id/problems": async (req) => {
      try {
        const id = Number(req.params.id);
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        const problems = await getContestProblems(config, id, force);
        // Cache the problem count so the contest list can show x/y even
        // before the user revisits this contest's problems page.
        try { recordProblemCount(await currentHandle(), id, problems.length); } catch {}
        return json(problems);
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/contests/:id/problem/:index": async (req) => {
      try {
        const id = Number(req.params.id);
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        return json(await getProblemStatementStructured(config, id, req.params.index, force));
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/contests/:id/standings": async (req) => {
      try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return json({ error: "contest id must be an integer" }, { status: 400 });
        const u = new URL(req.url);
        const from = Math.max(1, Number(u.searchParams.get("from") || "1") || 1);
        const count = Math.max(1, Math.min(100, Number(u.searchParams.get("count") || "50") || 50));
        const handles = (u.searchParams.get("handles") || "").trim();
        const force = u.searchParams.get("refresh") === "1";
        return json(await getStandings(config, id, from, count, handles, force));
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/contests/:id/submissions": async (req) => {
      try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return json({ error: "contest id must be an integer" }, { status: 400 });
        const u = new URL(req.url);
        const force = u.searchParams.get("refresh") === "1";
        const from = Math.max(1, Number(u.searchParams.get("from") || "1") || 1);
        const count = Math.max(1, Math.min(100, Number(u.searchParams.get("count") || "50") || 50));
        // Prefer explicit handle, then live cookie session, then config.
        let handle = (u.searchParams.get("handle") || "").trim();
        if (!handle) {
          handle = (config.handle || "").trim();
          try {
            cfJar = loadCodeforcesCookieJar();
            const r = await validateCodeforcesSession(config, cfJar);
            if (r.ok && r.handle) handle = r.handle;
          } catch {}
        }
        if (!handle) return json({ error: "no handle — set handle in Settings or log in" }, { status: 400 });
        return json(await getContestSubmissions(config, id, handle, force, from, count));
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/contests/:id/submissions/:subId/source": {
      GET: async (req) => {
        try {
          const id = Number(req.params.id);
          const subId = Number(req.params.subId);
          if (!Number.isInteger(id) || !Number.isInteger(subId)) {
            return json({ ok: false, error: "invalid id" }, { status: 400 });
          }
          const force = new URL(req.url).searchParams.get("refresh") === "1";
          if (force) {
            deleteCachedSubmissionCode(id, subId);
          } else {
            const cached = loadCachedSubmissionCode(id, subId);
            if (cached) {
              return json({ ok: true, code: cached, cached: true });
            }
          }
          // 2. Try fetching from Codeforces
          cfJar = loadCodeforcesCookieJar();
          const url = `https://codeforces.com/contest/${id}/submission/${subId}`;
          const res = await jarFetchViaCurl(cfJar, url, { headers: { "User-Agent": cfJar.userAgent() } });
          if (!res.ok) return json({ ok: false, status: res.status });
          const html = await res.text();
          const match = html.match(/<pre[^>]*id=["']program-source-text["'][^>]*>([\s\S]*?)<\/pre>/i);
          if (match && match[1]) {
            const formatted = saveCachedSubmissionCode(id, subId, match[1]);
            return json({ ok: true, code: formatted });
          }
          return json({ ok: false, error: "source not found" });
        } catch (e: any) {
          return json({ ok: false, error: e.message });
        }
      },
      POST: async (req) => {
        try {
          const id = Number(req.params.id);
          const subId = Number(req.params.subId);
          if (!Number.isInteger(id) || !Number.isInteger(subId)) {
            return json({ ok: false, error: "invalid id" }, { status: 400 });
          }
          const body = await req.json().catch(() => ({}));
          const code = typeof body.code === "string" ? body.code : "";
          const language = typeof body.language === "string" ? body.language : undefined;
          if (!code.trim()) {
            return json({ ok: false, error: "code required" }, { status: 400 });
          }
          const formatted = saveCachedSubmissionCode(id, subId, code, language);
          return json({ ok: true, code: formatted });
        } catch (e: any) {
          return json({ ok: false, error: e.message }, { status: 500 });
        }
      },
    },

    "/api/contests/:id/my-status": async (req) => {
      try {
        const id = Number(req.params.id);
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        // Always reload the cookie jar so a fresh login from the webview is
        // visible without restarting the server.
        cfJar = loadCodeforcesCookieJar();
        // Prefer handle confirmed by the live cookie session — covers users
        // who logged in via the embedded webview but never set the handle in
        // Settings. Falls back to config.handle so this still works without
        // an active session (e.g. when API key is configured but cookies
        // aren't fresh).
        let effectiveHandle = (config.handle || "").trim();
        try {
          const r = await validateCodeforcesSession(config, cfJar);
          if (r.ok && r.handle) effectiveHandle = r.handle;
        } catch {}
        const cfgWithHandle = effectiveHandle
          ? { ...config, handle: effectiveHandle }
          : config;
        // Try the API first (cheap, structured). If it comes back empty —
        // bad API key, anonymous endpoint disagreement, contest too old, or
        // CF rate-limiting — fall back to scraping /contest/{id}/my via the
        // logged-in cookie jar. Then merge: scrape fills holes the API
        // missed, but the API result wins for any index it knows about.
        let api: { byIndex: Record<string, "AC" | "WA"> } = { byIndex: {} };
        try {
          api = await getMyContestStatus(cfgWithHandle, id, force);
        } catch {}
        let scrape: { byIndex: Record<string, "AC" | "WA"> } = { byIndex: {} };
        if (!cfJar.isEmpty()) {
          try {
            scrape = await scrapeMyContestStatus(cfJar, config, id, force);
          } catch {}
        }
        const byIndex: Record<string, "AC" | "WA"> = { ...scrape.byIndex };
        for (const [k, v] of Object.entries(api.byIndex)) {
          if (v === "AC" || !byIndex[k]) byIndex[k] = v;
        }
        // Persist + merge with whatever was previously recorded so AC
        // verdicts survive even when CF rate-limits the current poll.
        let merged = byIndex;
        try {
          if (Object.keys(byIndex).length > 0) {
            const entry = mergeContestAc(effectiveHandle, id, byIndex);
            merged = entry.byIndex;
          } else {
            const prev = loadContestAc(effectiveHandle, id);
            if (prev) merged = prev.byIndex;
          }
        } catch {}
        return json({ byIndex: merged });
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/ac-summary": async () => {
      try {
        return json(loadAcSummary(await currentHandle()));
      } catch (e: any) {
        return json({ error: e.message }, { status: 500 });
      }
    },

    // Sync ALL solves in one shot: pull the full submission history
    // (user.status), fold it into per-contest AC/WA, persist under the current
    // handle, and return the fresh summary. This is what the contest list's
    // refresh calls so "x/y solved" fills in for every contest at once, instead
    // of only the ones the user has opened. Falls back to the stored summary if
    // no handle / the pull fails, so the list still shows what we already know.
    "/api/ac-sync": async (req) => {
      try {
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        const handle = await currentHandle();
        if (!handle) return json(loadAcSummary(""));
        try {
          const subs = await getUserStatus(config, handle, force);
          const byContest: Record<string, Record<string, "AC" | "WA">> = {};
          for (const s of subs) {
            const cid = s.problem.contestId || s.contestId;
            const idx = s.problem.index;
            if (!cid || !idx) continue;
            const key = String(cid);
            const bucket = (byContest[key] ??= {});
            if (s.verdict === "OK") bucket[idx] = "AC";
            else if (bucket[idx] !== "AC") bucket[idx] = "WA";
          }
          mergeContestAcBulk(handle, byContest);
        } catch { /* keep whatever is already stored */ }
        return json(loadAcSummary(handle));
      } catch (e: any) {
        return json({ error: e.message }, { status: 500 });
      }
    },

    "/api/user/me": async (req) => {
      try {
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        // Reload jar from disk so freshly-written cookies from the webview
        // are visible immediately.
        cfJar = loadCodeforcesCookieJar();
        // Prefer the handle confirmed by the live cookie session; fall back
        // to the configured handle so the badge renders even before login.
        let handle = (config.handle || "").trim();
        try {
          const r = await validateCodeforcesSession(config, cfJar);
          if (r.ok && r.handle) handle = r.handle;
        } catch {}
        if (!handle) return json({ error: "no handle" }, { status: 404 });
        const u = await getUserInfo(config, handle, force);
        return json({ ...u, tier: ratingTier(u.rating) });
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/user/status": async (req) => {
      try {
        if (!isAuthenticated(config)) return json({ error: "API key required. Set handle, apiKey, apiSecret in Settings." }, { status: 400 });
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        cfJar = loadCodeforcesCookieJar();
        let handle = (config.handle || "").trim();
        try {
          const r = await validateCodeforcesSession(config, cfJar);
          if (r.ok && r.handle) handle = r.handle;
        } catch {}
        if (!handle) return json({ error: "no handle" }, { status: 404 });
        return json(await getUserStatus(config, handle, force));
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/user/rating-history": async (req) => {
      try {
        if (!isAuthenticated(config)) return json({ error: "API key required. Set handle, apiKey, apiSecret in Settings." }, { status: 400 });
        const force = new URL(req.url).searchParams.get("refresh") === "1";
        cfJar = loadCodeforcesCookieJar();
        let handle = (config.handle || "").trim();
        try {
          const r = await validateCodeforcesSession(config, cfJar);
          if (r.ok && r.handle) handle = r.handle;
        } catch {}
        if (!handle) return json({ error: "no handle" }, { status: 404 });
        return json(await getUserRatingHistory(config, handle, force));
      } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
    },

    "/api/friends": async (req) => {
      try {
        const force = new URL(req.url).searchParams.get("refresh") === "1" || new URL(req.url).searchParams.get("force") === "true";
        const friends = loadFriends();
        const handles = friends.map((f) => f.handle);
        let profiles: Record<string, any> = {};
        if (handles.length > 0) {
          try {
            profiles = await getUsersInfo(config, handles, force);
          } catch {
            // non-fatal
          }
          await Promise.allSettled(
            handles.map(async (h) => {
              try {
                const subs = await getUserStatus(config, h, force);
                const solvedSet = new Set<string>();
                for (const s of subs) {
                  if (s.verdict === "OK") {
                    const cid = s.problem?.contestId ?? s.contestId;
                    const idx = s.problem?.index ?? s.problem?.name;
                    solvedSet.add((cid != null && idx) ? `${cid}-${idx}` : (s.problem?.name || String(s.id)));
                  }
                }
                const key = h.toLowerCase();
                if (!profiles[key]) {
                  profiles[key] = { handle: h };
                }
                profiles[key].solvedCount = solvedSet.size;
                profiles[key].totalSubmissions = subs.length;
                profiles[h] = profiles[key];
              } catch {
                // non-fatal
              }
            })
          );
        }
        return json({ ok: true, friends, profiles });
      } catch (e: any) {
        return json({ error: e.message }, { status: 500 });
      }
    },

    "/api/friends/import-cf": {
      POST: async () => {
        try {
          const handles = await getFriendsFromCf(config);
          const { friends, importedCount } = importFriends(handles, "CF 星标好友");
          return json({ ok: true, importedCount, totalFriends: friends.length, friends });
        } catch (e: any) {
          return json({ error: e.message || "Failed to import friends from Codeforces" }, { status: 400 });
        }
      },
    },

    "/api/friends/batch": {
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const handles: string[] = Array.isArray(body?.handles)
            ? body.handles
            : typeof body?.handles === "string"
            ? body.handles.split(/[\s,]+/).filter(Boolean)
            : [];
          if (handles.length === 0) {
            return json({ error: "No handles provided" }, { status: 400 });
          }
          const notePrefix = typeof body?.note === "string" ? body.note : undefined;
          const { friends, importedCount } = importFriends(handles, notePrefix);
          return json({ ok: true, importedCount, totalFriends: friends.length, friends });
        } catch (e: any) {
          return json({ error: e.message || "Failed to batch add friends" }, { status: 400 });
        }
      },
    },

    "/api/friends/:handle": {

      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const { friends, added } = addFriend(req.params.handle, body?.note);
          return json({ ok: true, friends, added });
        } catch (e: any) {
          return json({ error: e.message }, { status: 400 });
        }
      },
      DELETE: (req) => {
        try {
          const { friends, removed } = removeFriend(req.params.handle);
          return json({ ok: true, friends, removed });
        } catch (e: any) {
          return json({ error: e.message }, { status: 400 });
        }
      },
    },

    "/api/user/profile/:handle": async (req) => {
      try {
        const force = new URL(req.url).searchParams.get("refresh") === "1" || new URL(req.url).searchParams.get("force") === "true";
        const handle = validateHandle(req.params.handle);
        const info = await getUserInfo(config, handle, force);
        const followed = isFriend(handle);
        let recentSubmissions: any[] = [];
        let solvedCount = 0;
        let totalSubmissions = 0;
        try {
          const allSubs = await getUserStatus(config, handle, force);
          totalSubmissions = allSubs.length;
          const solvedSet = new Set<string>();
          for (const s of allSubs) {
            if (s.verdict === "OK") {
              const cid = s.problem?.contestId ?? s.contestId;
              const idx = s.problem?.index ?? s.problem?.name;
              solvedSet.add((cid != null && idx) ? `${cid}-${idx}` : (s.problem?.name || String(s.id)));
            }
          }
          solvedCount = solvedSet.size;
          recentSubmissions = allSubs.slice(0, 15);
        } catch (e: any) {
          console.error(`[cfapp] getUserStatus failed for ${handle}:`, e?.message || e);
        }
        let ratingChanges: any[] = [];
        try {
          const allChanges = await getUserRatingHistory(config, handle, force);
          ratingChanges = allChanges.slice(-8);
        } catch {
          // non-fatal
        }
        return json({
          ok: true,
          info: { ...info, tier: ratingTier(info.rating) },
          isFriend: followed,
          solvedCount,
          totalSubmissions,
          recentSubmissions,
          ratingChanges,
        });
      } catch (e: any) {
        return json({ error: e.message }, { status: 404 });
      }
    },

    "/api/auth/logout": {
      POST: () => {
        // Server-side: drop the cookie file the API uses for sign-in.
        // The webview partition is cleared in the Electron main process via IPC.
        try {
          // Legacy cftui path (Linux-style only) — keep for one-shot import.
          const file = join(homedir(), ".config", "cftui", "codeforces-cookies.json");
          if (existsSync(file)) writeFileSync(file, JSON.stringify({ version: 1, cookies: [] }, null, 2));
        } catch {}
        cfJar = loadCodeforcesCookieJar();
        authCache = null;
        return json({ ok: true });
      },
    },

    "/api/draft/:id/:index": {
      GET: (req) => {
        const u = new URL(req.url);
        const lang = u.searchParams.get("lang") ?? undefined;
        return json({ code: loadDraft(req.params.id, req.params.index, lang) });
      },
      PUT: async (req) => {
        try {
          const u = new URL(req.url);
          const { code, lang: bodyLang, langId } = await req.json();
          const lang = u.searchParams.get("lang") ?? bodyLang ?? (langId !== undefined ? String(langId) : undefined);
          if (code !== undefined && typeof code !== "string") {
            return json({ error: "code must be a string" }, { status: 400 });
          }
          saveDraft(req.params.id, req.params.index, code ?? "", lang);
          return json({ ok: true });
        } catch (e: any) {
          return json({ error: e.message }, { status: 500 });
        }
      },
    },

    "/api/submit/:id/:index": {
      POST: async (req) => {
        try {
          const { code, languageId } = await req.json();
          if (typeof code !== "string" || !code.trim()) {
            return json({ error: "code must be a non-empty string" }, { status: 400 });
          }
          if (!Number.isInteger(languageId)) {
            return json({ error: "languageId must be an integer" }, { status: 400 });
          }
          if (!LANGUAGES.some((language) => language.id === languageId)) {
            return json({ error: `unsupported languageId: ${languageId}` }, { status: 400 });
          }
          const id = Number(req.params.id);
          if (!Number.isInteger(id)) {
            return json({ error: "contest id must be an integer" }, { status: 400 });
          }
          const result = await submitCode(config, id, req.params.index, code, languageId);
          return json({ result });
        } catch (e: any) { return json({ error: e.message }, { status: 500 }); }
      },
    },


    // Settings: list models from the OpenAI-compatible provider. Body may
    // override baseUrl/apiKey so the form can probe values before autosave
    // lands on disk.
    "/api/ai/models": {
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const baseUrl = String(body?.baseUrl ?? config.ai.baseUrl ?? "").trim();
          const apiKey = String(body?.apiKey ?? config.ai.apiKey ?? "");
          const proxy = body?.proxy !== undefined ? body.proxy : config.proxy;
          const verifySsl = body?.verifySsl !== undefined ? body.verifySsl : config.verifySsl;
          const result = await listAiModels({ baseUrl, apiKey, proxy, verifySsl });
          if ("error" in result) return json({ error: result.error }, { status: 502 });
          return json({ models: result.models });
        } catch (e: any) {
          return json({ error: e.message }, { status: 500 });
        }
      },
    },

    // Settings: smoke-test chat/completions (stream or non-stream). Same
    // override contract as /api/ai/models.
    "/api/ai/test": {
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const baseUrl = String(body?.baseUrl ?? config.ai.baseUrl ?? "").trim();
          const apiKey = String(body?.apiKey ?? config.ai.apiKey ?? "");
          const model = String(body?.model ?? config.ai.model ?? "").trim();
          const stream = !!body?.stream;
          const proxy = body?.proxy !== undefined ? body.proxy : config.proxy;
          const verifySsl = body?.verifySsl !== undefined ? body.verifySsl : config.verifySsl;
          const result = await testAiChat({ baseUrl, apiKey, model, stream, proxy, verifySsl });
          if (!result.ok) return json(result, { status: 502 });
          return json(result);
        } catch (e: any) {
          return json({ ok: false, error: e.message, latencyMs: 0 }, { status: 500 });
        }
      },
    },

    // Settings: fire several tiny completions under the current concurrency +
    // requestIntervalMs (+ rpm). A 429 means those knobs are too aggressive.
    "/api/ai/rate-test": {
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const baseUrl = String(body?.baseUrl ?? config.ai.baseUrl ?? "").trim();
          const apiKey = String(body?.apiKey ?? config.ai.apiKey ?? "");
          const model = String(body?.model ?? config.ai.model ?? "").trim();
          const concurrency = Number(body?.concurrency ?? config.ai.concurrency ?? 2);
          const requestIntervalMs = Number(
            body?.requestIntervalMs ?? config.ai.requestIntervalMs ?? 200,
          );
          const rpm = Number(body?.rpm ?? config.ai.rpm ?? 0);
          const proxy = body?.proxy !== undefined ? body.proxy : config.proxy;
          const verifySsl = body?.verifySsl !== undefined ? body.verifySsl : config.verifySsl;
          const result = await probeAiRateLimit({
            baseUrl,
            apiKey,
            model,
            concurrency,
            requestIntervalMs,
            rpm,
            proxy,
            verifySsl,
          });
          if (result.error && result.total === 0) {
            return json(result, { status: 400 });
          }
          return json(result);
        } catch (e: any) {
          return json({
            ok: false,
            rateLimited: false,
            total: 0,
            succeeded: 0,
            rateLimitedCount: 0,
            failedCount: 0,
            elapsedMs: 0,
            error: e.message,
            shots: [],
          }, { status: 500 });
        }
      },
    },

    
    "/api/render-translation": {
      POST: async (req) => {
        try {
          const body = await req.json() as { text?: string };
          const text = String(body?.text ?? "");
          return json({ html: renderTranslationHtml(text) });
        } catch (e: any) {
          return json({ error: e?.message ?? String(e) }, { status: 500 });
        }
      },
    },

    "/api/translate": {
      POST: async (req) => {
        try {
          const { text } = await req.json();
          if (!config.ai.apiKey) return json({ error: "AI key not configured" }, { status: 400 });
          const wantStream = config.ai.stream;
          // Abort only the *headers* phase: once the provider starts streaming,
          // the body is governed by translate-stream's per-read idle timeout. A
          // single global AbortController would wrongly kill a healthy long
          // translation, but a header-only timeout lets "provider never
          // responds at all" surface as a 502 instead of hanging forever
          // ("long text → silent no output").
          const ac = new AbortController();
          const headerTimer = setTimeout(() => ac.abort(), 60_000);
          const r = await fetch(`${config.ai.baseUrl.replace(/\/+$/, "")}/chat/completions`, withNetworkOptions(config, {
            method: "POST",
            signal: ac.signal,
            headers: {
              "content-type": "application/json",
              "authorization": `Bearer ${config.ai.apiKey}`,
            },
            body: JSON.stringify({
              model: config.ai.model,
              messages: buildTranslateMessages(config.ai.targetLang, text, config.ai.promptTemplate),
              temperature: 0.2,
              stream: wantStream,
            }),
          })).finally(() => clearTimeout(headerTimer));
          if (!r.ok) {
            const t = await r.text();
            return json({ error: `Upstream ${r.status}: ${t.slice(0, 200)}` }, { status: 502 });
          }
          if (wantStream && r.body) {
            return buildTranslateStreamResponse(r, renderTranslationHtml);
          }
          const j = await r.json();
          const out = j?.choices?.[0]?.message?.content ?? "";
          const translation = String(out).trim();
          return json({ translation, html: renderTranslationHtml(translation) });
        } catch (e: any) {
          return json({ error: e.message }, { status: 500 });
        }
      },
    },

    "/api/auth/status": async () => {
      // Always reload from disk so we pick up cookies the auth script just
      // wrote without restarting the server.
      cfJar = loadCodeforcesCookieJar();
      if (!cfJar.hasLoginCookie()) {
        authCache = null;
        return json({ ok: false, error: "No saved login cookies" });
      }
      const loginFingerprint = cfJar.loginFingerprint();
      // Reuse a recent result only for the exact same login-cookie set. A new
      // login immediately invalidates a cached failure instead of staying red
      // for the failure TTL.
      const now = Date.now();
      if (authCache?.loginFingerprint === loginFingerprint) {
        const ttl = authCache.ok ? AUTH_CACHE_OK_MS : AUTH_CACHE_FAIL_MS;
        if (now - authCache.ts < ttl) {
          return json({
            ok: authCache.ok,
            handle: authCache.handle ?? null,
            error: authCache.error ?? null,
            verified: authCache.verified,
          });
        }
      }
      try {
        const r = await validateCodeforcesSession(config, cfJar);
        if (!r.ok && r.error !== "Saved Codeforces cookies are not logged in" && cfJar.hasLoginCookie()) {
          // Network/Cloudflare failures are not logout events. Keep the last
          // known account alive and let submission/login flows refresh
          // clearance independently.
          const handle = authCache?.loginFingerprint === loginFingerprint
            ? authCache.handle
            : (config.handle || "").trim() || undefined;
          authCache = { ok: true, handle, error: r.error, verified: false, loginFingerprint, ts: now };
          return json({ ok: true, handle: handle ?? null, error: r.error, verified: false });
        }
        authCache = {
          ok: r.ok,
          handle: r.handle,
          error: r.error,
          verified: r.ok,
          loginFingerprint,
          ts: now,
        };
        return json({ ok: r.ok, handle: r.handle ?? null, error: r.error ?? null, verified: r.ok });
      } catch (e: any) {
        const handle = authCache?.loginFingerprint === loginFingerprint
          ? authCache.handle
          : (config.handle || "").trim() || undefined;
        authCache = { ok: true, handle, error: e.message, verified: false, loginFingerprint, ts: now };
        return json({ ok: true, handle: handle ?? null, error: e.message, verified: false });
      }
    },

    "/api/auth/ping": () => {
      // Local-only heartbeat: login cookies represent account state;
      // cf_clearance is merely an edge-verification token and may disappear
      // without logging the account out.
      cfJar = loadCodeforcesCookieJar();
      const hasLoginCookie = cfJar.hasLoginCookie();
      const loginFingerprint = cfJar.loginFingerprint();
      const matchingCache = authCache?.loginFingerprint === loginFingerprint ? authCache : null;
      const ok = hasLoginCookie && matchingCache?.ok !== false;
      return json({
        ok,
        fresh: cfJar.hasCookie("cf_clearance"),
        handle: ok ? (matchingCache?.handle || (config.handle || "").trim() || null) : null,
      });
    },

    "/api/auth/start": {
      POST: async (req) => {
        try {
          const body = await req.json().catch(() => ({}));
          const mode: string =
            body?.mode === "isolated" ? "--isolated" :
            body?.mode === "default-profile" ? "--default-profile" :
            ""; // default == clone
          const args = ["run", "scripts/auth-codeforces.ts"];
          if (mode) args.push(mode);
          // Background spawn — returns immediately. The user finishes login in
          // the launched Chromium; the script writes cookies to disk; the next
          // /api/auth/status poll picks them up.
          Bun.spawn(["bun", ...args], {
            stdio: ["ignore", "inherit", "inherit"],
            cwd: import.meta.dir + "/..",
          });
          return json({ ok: true });
        } catch (e: any) {
          return json({ error: e.message }, { status: 500 });
        }
      },
    },
  },
  development: { hmr: true, console: true },
});

console.log(`cfweb → http://localhost:${server.port}`);

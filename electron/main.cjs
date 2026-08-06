// Electron main process for cfapp.
// Responsibilities:
//   1. Spawn the Bun HTTP server (src/server.ts) as a child process.
//   2. Wait for it to bind a port, then open a BrowserWindow pointing at it.
//   3. Enable <webview> tags so the renderer can embed real Codeforces pages
//      under a persistent partition (persist:cf) — that partition gives us
//      Chromium-backed cookies, cf_clearance, fingerprint, the lot.
const { app, BrowserWindow, Menu, session, ipcMain, shell, dialog, clipboard, nativeImage } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const { pathToFileURL } = require("url");
const fs = require("fs");
const os = require("os");
const net = require("net");

const PORT = Number(process.env.CFAPP_PORT || 3000);
const IS_PACKAGED = app.isPackaged;
const REPO_ROOT = IS_PACKAGED ? path.join(process.resourcesPath, "app") : path.resolve(__dirname, "..");

// Platform-aware config dir — must match src/paths.ts configDir().
function configDir() {
  if (process.env.CFAPP_CONFIG_DIR) return process.env.CFAPP_CONFIG_DIR;
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "cfapp");
  }
  if (process.platform === "win32") {
    const base = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(base, "cfapp");
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
  return path.join(xdg, "cfapp");
}

// Resolve the Bun binary for this OS. Packaged builds ship a platform-matched
// binary under resources/; dev uses PATH. Wrong-arch packages fall back to PATH.
function resolveBunPath() {
  if (IS_PACKAGED) {
    const res = process.resourcesPath;
    const candidates = process.platform === "win32"
      ? [
          path.join(res, "bun", "bun.exe"),
          path.join(res, "bun.exe"),
          path.join(res, "bun"),
        ]
      : [
          path.join(res, "bun"),
          path.join(res, "bun", "bun"),
        ];
    for (const c of candidates) {
      try { if (fs.existsSync(c)) return c; } catch {}
    }
  }
  return process.platform === "win32" ? "bun.exe" : "bun";
}

const BUN_PATH = resolveBunPath();
const COOKIE_FILE = path.join(configDir(), "codeforces-cookies.json");

// Pin a UA whose major Chrome version matches Electron's Chromium, AND whose
// platform token matches this OS (X11 vs Macintosh vs Windows NT). Cloudflare
// compares UA to TLS/JS fingerprints; a Linux UA on macOS causes clearance drift.
// Keep in sync with chromeUserAgent() in src/paths.ts (Chrome 148 / Electron 42).
const CHROME_FULL = "148.0.0.0";
function chromeUserAgent() {
  if (process.platform === "darwin") {
    return (
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
      `(KHTML, like Gecko) Chrome/${CHROME_FULL} Safari/537.36`
    );
  }
  if (process.platform === "win32") {
    return (
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      `(KHTML, like Gecko) Chrome/${CHROME_FULL} Safari/537.36`
    );
  }
  return (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
    `Chrome/${CHROME_FULL} Safari/537.36`
  );
}
const CF_USER_AGENT = chromeUserAgent();
let bunProc = null;
let mainWindow = null;

async function syncCfCookiesToFile() {
  // Read all codeforces.com cookies from the persist:cf session and write
  // them to ~/.config/cfapp/codeforces-cookies.json in the same shape
  // saveCodeforcesCookies() uses, so /api/auth/status (and any future
  // server-side CF call) can pick up the webview's logged-in session.
  try {
    const ses = session.fromPartition("persist:cf");
    const cookies = await ses.cookies.get({});
    const cfCookies = cookies
      .filter((c) => /(^|\.)codeforces\.com$/i.test(c.domain || ""))
      .map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expirationDate,
        httpOnly: c.httpOnly,
        secure: c.secure,
      }));
    if (cfCookies.length === 0) return;
    fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
    const data = {
      version: 1,
      savedAt: Date.now(),
      source: "electron-webview",
      userAgent: CF_USER_AGENT,
      cookies: cfCookies,
    };
    fs.writeFileSync(COOKIE_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
    try { fs.chmodSync(COOKIE_FILE, 0o600); } catch {}
  } catch (e) {
    console.error(`[cfapp] cookie sync failed: ${e.message}`);
  }
}

async function purgeStaleClearance() {
  // The cf_clearance cookie is bound to the exact UA that solved Cloudflare's
  // challenge. If the saved cookie file was issued under an older
  // CF_USER_AGENT (e.g. we just bumped Chrome/124 → Chrome/148), the existing
  // cf_clearance will be rejected immediately and the user will see an
  // endless Cloudflare verification loop. Delete only cf_clearance — keep
  // JSESSIONID/X-User so the login session is preserved. Webview will solve
  // a fresh challenge on the next CF visit under the new UA.
  try {
    const ses = session.fromPartition("persist:cf");
    let savedUA = null;
    try {
      const data = JSON.parse(fs.readFileSync(COOKIE_FILE, "utf-8"));
      savedUA = data && typeof data.userAgent === "string" ? data.userAgent : null;
    } catch {}
    if (savedUA && savedUA !== CF_USER_AGENT) {
      console.log(`[cfapp] UA changed (${savedUA.match(/Chrome\/[0-9]+/)?.[0]} → ${CF_USER_AGENT.match(/Chrome\/[0-9]+/)?.[0]}); purging cf_clearance`);
      try {
        const cookies = await ses.cookies.get({ name: "cf_clearance" });
        for (const c of cookies) {
          const proto = c.secure ? "https" : "http";
          const host = (c.domain || "").replace(/^\./, "");
          if (!host) continue;
          await ses.cookies.remove(`${proto}://${host}${c.path || "/"}`, c.name);
        }
      } catch (e) {
        console.error(`[cfapp] cf_clearance purge failed: ${e.message}`);
      }
      // Rewrite the file so the new UA is pinned immediately, even before
      // the next Set-Cookie event arrives.
      await syncCfCookiesToFile();
    }
  } catch {}
}

let lastClearancePurgeAt = 0;
let clearanceSolverWindow = null;
let lastSolverLaunchAt = 0;

async function solveClearanceInBackground(reason) {
  // Open a small visible BrowserWindow on persist:cf and navigate it to
  // codeforces.com. Cloudflare serves the interstitial; Turnstile JS runs,
  // pulls challenge.cloudflare.com assets, and writes a fresh cf_clearance
  // into the partition's cookie store. We then close the window.
  //
  // The window MUST be visible (not show:false) — Chromium pauses/throttles
  // JS timers on hidden windows, and Turnstile relies on setTimeout/rAF
  // tick rates that get strangled below ~1Hz when hidden. The window starts
  // tucked into a 1x1 corner so it's nearly invisible; if Turnstile is still
  // running after 10s we resize it so the user can see what's happening.
  if (Date.now() - lastSolverLaunchAt < 60_000) {
    console.log(`[cfapp] solver throttled (cooldown)`);
    return;
  }
  lastSolverLaunchAt = Date.now();
  if (clearanceSolverWindow && !clearanceSolverWindow.isDestroyed()) {
    console.log(`[cfapp] solver already running`);
    return;
  }
  try {
    console.log(`[cfapp] launching background clearance solver: ${reason}`);
    const win = new BrowserWindow({
      // Tiny, in the bottom-right corner — visible to Chromium but easy to
      // miss. Will get resized later if Turnstile takes too long.
      width: 200,
      height: 80,
      x: 10,
      y: 10,
      show: true,
      frame: false,
      skipTaskbar: true,
      alwaysOnTop: false,
      focusable: false,
      title: "cfapp — refreshing CF access…",
      webPreferences: {
        partition: "persist:cf",
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    clearanceSolverWindow = win;
    const ses = session.fromPartition("persist:cf");
    let done = false;
    let resizeTimer = null;
    let hardTimer = null;
    const cleanup = (reason) => {
      if (done) return;
      done = true;
      console.log(`[cfapp] solver closing: ${reason}`);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try { ses.cookies.off("changed", onChanged); } catch {}
      try { if (!win.isDestroyed()) win.close(); } catch {}
      clearanceSolverWindow = null;
    };
    const onChanged = (_e, cookie) => {
      if (cookie?.name === "cf_clearance" && /(^|\.)codeforces\.com$/i.test(cookie.domain || "")) {
        console.log(`[cfapp] solver got fresh cf_clearance`);
        // Sync to disk now so /api/* recovers immediately rather than
        // waiting for the debounced cookie-sync timer.
        syncCfCookiesToFile().catch(() => {});
        cleanup("got cf_clearance");
      }
    };
    ses.cookies.on("changed", onChanged);
    // If Turnstile is still running after 10s, surface the window so the
    // user can see the interstitial / click the checkbox if needed.
    resizeTimer = setTimeout(() => {
      try {
        if (!win.isDestroyed()) {
          console.log(`[cfapp] solver still working after 10s — making visible`);
          win.setSize(500, 400);
          win.center();
          win.setTitle("cfapp — Cloudflare verification");
        }
      } catch {}
    }, 10_000);
    // Hard timeout — if Turnstile never finishes, don't leak the window.
    hardTimer = setTimeout(() => cleanup("30s timeout"), 30_000);
    // If the user closes the surfaced window manually, treat it as done.
    win.on("closed", () => cleanup("window closed"));
    win.webContents.on("did-fail-load", (_e, code, desc, url) => {
      console.log(`[cfapp] solver nav fail ${code} ${desc} @ ${url}`);
    });
    win.webContents.on("did-finish-load", () => {
      console.log(`[cfapp] solver nav finished — Turnstile may still be in flight`);
    });
    try {
      await win.loadURL("https://codeforces.com/");
    } catch (e) {
      console.error(`[cfapp] solver loadURL threw: ${e.message}`);
      // Don't cleanup yet — loadURL throws on non-2xx but Turnstile is
      // typically served with 403 + HTML, and the JS still runs.
    }
  } catch (e) {
    console.error(`[cfapp] solver launch failed: ${e.message}`);
    clearanceSolverWindow = null;
  }
}

// Cooldown so repeated top-level 403 navigations only trigger one cookie wipe.
// Subresource failures are deliberately ignored by the response hook below.
async function purgeClearanceCookies(reason) {
  if (Date.now() - lastClearancePurgeAt < 30_000) return;
  lastClearancePurgeAt = Date.now();
  try {
    const ses = session.fromPartition("persist:cf");
    const cookies = await ses.cookies.get({ name: "cf_clearance" });
    if (cookies.length === 0) return;
    console.log(`[cfapp] purging cf_clearance (${cookies.length}): ${reason}`);
    for (const c of cookies) {
      const proto = c.secure ? "https" : "http";
      const host = (c.domain || "").replace(/^\./, "");
      if (!host) continue;
      try {
        await ses.cookies.remove(`${proto}://${host}${c.path || "/"}`, c.name);
      } catch {}
    }
    // Push the change to the on-disk cookie file so server-side calls see
    // the missing cf_clearance immediately, instead of waiting for the
    // debounced "changed" event to flush.
    await syncCfCookiesToFile();
    // Don't just delete and wait — kick off a background nav that lets
    // Turnstile JS issue a fresh clearance, so the user isn't stranded.
    solveClearanceInBackground(`after purge: ${reason}`);
  } catch (e) {
    console.error(`[cfapp] cf_clearance purge failed: ${e.message}`);
  }
}

function attachCookieSync() {
  const ses = session.fromPartition("persist:cf");
  // Pin the partition UA so the cf_clearance Cloudflare hands out is bound
  // to this exact UA — and so the server can replay it without triggering
  // a fresh challenge.
  try { ses.setUserAgent(CF_USER_AGENT); } catch {}
  // Electron's default Sec-CH-UA brands include `"Electron";v="42"`, which
  // Cloudflare uses to flag the visitor as a bot. We can't simply rewrite
  // the header to a fake Chrome value: navigator.userAgentData inside the
  // webview still reports Electron, so CF's JS challenge compares the two
  // and revokes cf_clearance once it spots the lie. Safer choice: DELETE
  // the client-hint headers on CF requests entirely. Missing hints look
  // like a legacy/non-Chromium client, which CF falls back on UA for —
  // no contradiction to detect.
  try {
    ses.webRequest.onBeforeSendHeaders((details, cb) => {
      const h = details.requestHeaders;
      const host = (() => { try { return new URL(details.url).hostname; } catch { return ""; } })();
      if (/(^|\.)codeforces\.com$/i.test(host) || /(^|\.)cloudflare\.com$/i.test(host)) {
        h["User-Agent"] = CF_USER_AGENT;
        delete h["sec-ch-ua"];
        delete h["Sec-CH-UA"];
        delete h["sec-ch-ua-mobile"];
        delete h["Sec-CH-UA-Mobile"];
        delete h["sec-ch-ua-platform"];
        delete h["Sec-CH-UA-Platform"];
        delete h["sec-ch-ua-full-version-list"];
        delete h["Sec-CH-UA-Full-Version-List"];
        delete h["X-DevTools-Emulate-Network-Conditions-Client-Id"];
      }
      cb({ requestHeaders: h });
    });
  } catch (e) {
    console.error(`[cfapp] header rewrite hook failed: ${e.message}`);
  }
  // Catch an actual top-level CF navigation rejected by the edge. Images,
  // scripts, XHRs and Turnstile helper requests can fail independently; using
  // those 403s as a logout signal caused valid clearance cookies to be purged
  // repeatedly and made the auth indicator appear to flap offline.
  try {
    ses.webRequest.onHeadersReceived((details, cb) => {
      try {
        const host = (() => { try { return new URL(details.url).hostname; } catch { return ""; } })();
        if (
          details.resourceType === "mainFrame" &&
          details.statusCode === 403 &&
          /(^|\.)codeforces\.com$/i.test(host)
        ) {
          // Fire-and-forget — don't block the response.
          purgeClearanceCookies(`top-level webview 403 on ${host}`);
        }
      } catch {}
      cb({});
    });
  } catch (e) {
    console.error(`[cfapp] response hook failed: ${e.message}`);
  }
  let pending = false;
  // Debounce — CF login fires several Set-Cookie events in quick succession.
  ses.cookies.on("changed", (_e, cookie) => {
    if (!/(^|\.)codeforces\.com$/i.test(cookie.domain || "")) return;
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; syncCfCookiesToFile(); }, 300);
  });
}

function waitForPort(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const sock = net.createConnection({ host: "127.0.0.1", port });
      sock.once("connect", () => { sock.destroy(); resolve(); });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() > deadline) reject(new Error(`port ${port} never opened`));
        else setTimeout(tryOnce, 200);
      });
    };
    tryOnce();
  });
}

function startBun() {
  // Spawn `bun run src/server.ts` from the repo root. Inherit stdio so logs
  // go to the same terminal Electron was launched from.
  const SERVER_ENTRY = IS_PACKAGED ? "src/server-prod.ts" : "src/server.ts";
  bunProc = spawn(BUN_PATH, ["run", SERVER_ENTRY], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: String(PORT), ...(IS_PACKAGED ? { NODE_ENV: "production" } : {}) },
    stdio: "inherit",
  });
  bunProc.on("exit", (code) => {
    console.log(`[cfapp] bun server exited (${code})`);
    // If the server dies, kill the window so we don't leave a useless app open.
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });
}

// Right-click edit menu (cut/copy/paste). Electron does not show Chromium's
// default context menu once ApplicationMenu is cleared — without this, the
// submit code editor and CF <webview> inputs get no paste entry at all.
function ownerWindow(contents) {
  try {
    const win = BrowserWindow.fromWebContents(contents);
    if (win && !win.isDestroyed()) return win;
  } catch {}
  try {
    if (typeof contents.getOwnerBrowserWindow === "function") {
      const win = contents.getOwnerBrowserWindow();
      if (win && !win.isDestroyed()) return win;
    }
  } catch {}
  try {
    // Guest webContents (inside <webview>) — walk to host page, then window.
    const host = contents.hostWebContents;
    if (host) {
      const win = BrowserWindow.fromWebContents(host);
      if (win && !win.isDestroyed()) return win;
    }
  } catch {}
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
}

function callEdit(contents, method) {
  return () => {
    try {
      if (contents && !contents.isDestroyed() && typeof contents[method] === "function") {
        contents[method]();
      }
    } catch {}
  };
}

function attachEditContextMenu(contents) {
  if (!contents || contents.isDestroyed?.()) return;
  // Avoid double-binding if web-contents-created fires more than once.
  if (contents.__cfappCtxMenuAttached) return;
  contents.__cfappCtxMenuAttached = true;

  contents.on("context-menu", (_event, params) => {
    try {
      const flags = params.editFlags || {};
      const hasSelection = !!(params.selectionText && String(params.selectionText).length);
      const editable = !!params.isEditable;
      // ACE / some CF widgets may not always set isEditable; still offer paste
      // when Chromium reports canPaste.
      const canEdit = editable || flags.canPaste || flags.canCut || flags.canDelete;
      if (!canEdit && !hasSelection && !flags.canCopy) return;

      // Prefer webContents.cut/copy/paste over Menu roles: roles target the
      // focused BrowserWindow webContents and miss <webview> guests.
      /** @type {import("electron").MenuItemConstructorOptions[]} */
      const template = [];
      if (canEdit) {
        template.push(
          { label: "撤销", enabled: !!flags.canUndo, click: callEdit(contents, "undo") },
          { label: "重做", enabled: !!flags.canRedo, click: callEdit(contents, "redo") },
          { type: "separator" },
          { label: "剪切", enabled: !!flags.canCut, click: callEdit(contents, "cut") },
          { label: "复制", enabled: !!flags.canCopy, click: callEdit(contents, "copy") },
          { label: "粘贴", enabled: !!flags.canPaste, click: callEdit(contents, "paste") },
          { label: "删除", enabled: !!flags.canDelete, click: callEdit(contents, "delete") },
          { type: "separator" },
          { label: "全选", enabled: !!flags.canSelectAll, click: callEdit(contents, "selectAll") },
        );
      } else {
        template.push(
          { label: "复制", enabled: !!flags.canCopy || hasSelection, click: callEdit(contents, "copy") },
          { label: "全选", enabled: !!flags.canSelectAll, click: callEdit(contents, "selectAll") },
        );
      }

      const menu = Menu.buildFromTemplate(template);
      menu.popup({ window: ownerWindow(contents) });
    } catch (e) {
      console.warn("[cfapp] context-menu failed:", e && e.message);
    }
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "cfapp",
    // Frameless on every platform: the app draws its own chrome in .topbar,
    // which carries -webkit-app-region: drag (src/web/styles/base.css) so the
    // window still moves by dragging it. No autoHideMenuBar — a frameless
    // window has no menubar to hide, and Menu.setApplicationMenu(null) already
    // drops the application menu in app.whenReady().
    //
    // titleBarStyle: "hidden"/"hiddenInset" is deliberately NOT used: it is
    // macOS-only (no effect on Linux/Windows) and would keep the traffic-light
    // buttons. Consequence of going fully frameless: there is no clickable
    // close button anywhere, so quitting is Alt+F4 / Cmd+Q or a compositor
    // gesture. On macOS note that window-all-closed does not app.quit(), so
    // Cmd+W leaves the process running (activate reopens a window) — Cmd+Q
    // is the actual quit.
    frame: false,
    webPreferences: {
      // <webview> is required for embedded CF pages.
      webviewTag: true,
      // We don't expose any Node APIs to the renderer — the UI is plain
      // React talking to the Bun HTTP API. Keeping these off matches a
      // normal browser security model.
      nodeIntegration: false,
      contextIsolation: true,
      // Bridges window.cfapp.logoutCf() to ipcMain.handle below.
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  attachEditContextMenu(mainWindow.webContents);
  // Clear only the HTTP cache (not cookies/localStorage) before loading. All
  // assets come from the local Bun server, so re-fetching costs nothing, and
  // this guarantees runtime-generated resources like /fonts/fonts.css are never
  // shadowed by a stale cached copy after fonts are added. Without this, new
  // font picks render as "回退" until the old cache entry expires.
  try { await mainWindow.webContents.session.clearCache(); } catch {}
  await mainWindow.loadURL(`http://127.0.0.1:${PORT}/`);
}

// Renderer IPC bridges. Registered immediately at load so a hot-reloaded
// renderer never races an unregistered channel (and so `electron .` always
// picks up print-to-pdf after a full restart of the main process).
function registerIpcHandlers() {
  try { ipcMain.removeHandler("cfapp:logout-cf"); } catch {}
  try { ipcMain.removeHandler("cfapp:print-to-pdf"); } catch {}
  try { ipcMain.removeHandler("cfapp:preview-pdf"); } catch {}
  try { ipcMain.removeHandler("cfapp:copy-image"); } catch {}
  try { ipcMain.removeHandler("cfapp:open-export"); } catch {}
  try { ipcMain.removeHandler("cfapp:save-export"); } catch {}

  // Logout: clear the persist:cf partition so cf_clearance, JSESSIONID,
  // X-User, the lot, are wiped. Also delete the cookie file the server uses
  // for API calls (the server clears its own copy in /api/auth/logout, this
  // is belt + suspenders for the case where the renderer calls the IPC alone).
  ipcMain.handle("cfapp:logout-cf", async () => {
    try {
      const ses = session.fromPartition("persist:cf");
      await ses.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "websql", "serviceworkers", "cachestorage"] });
      try { fs.unlinkSync(COOKIE_FILE); } catch {}
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // Print the main window to PDF using Chromium's print engine (vector text,
  // tiny files). The renderer toggles .cfapp-printing CSS so only the problem
  // statement is visible before invoking this.
  ipcMain.handle("cfapp:print-to-pdf", async () => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, error: "no window" };
      }
      const data = await mainWindow.webContents.printToPDF({
        printBackground: true,
        landscape: false,
        pageSize: "A4",
        // No printer-style margins — CSS @page handles any padding.
        // "none" avoids the large blank band from default Chromium margins
        // combined with break-inside:avoid on tall translation cards.
        margins: {
          marginType: "custom",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
        },
        preferCSSPageSize: true,
      });
      // Return as base64 — IPC clones Buffers poorly across some Electron versions.
      return { ok: true, base64: Buffer.from(data).toString("base64") };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });

  ipcMain.handle("cfapp:preview-pdf", async (_event, payload) => {
    let previewWindow = null;
    let previewDir = null;
    try {
      const base64 = payload && payload.base64;
      if (!base64 || typeof base64 !== "string") {
        return { ok: false, error: "missing base64" };
      }
      const requestedName = String(payload?.defaultName || "problem.pdf")
        .replace(/[\\/]/g, "-")
        .replace(/[\x00-\x1f]/g, "")
        .slice(0, 180) || "problem.pdf";
      const filename = requestedName.toLowerCase().endsWith(".pdf")
        ? requestedName
        : `${requestedName}.pdf`;
      previewDir = fs.mkdtempSync(path.join(app.getPath("temp"), "cfapp-pdf-preview-"));
      const filePath = path.join(previewDir, filename);
      fs.writeFileSync(filePath, Buffer.from(base64, "base64"));

      previewWindow = new BrowserWindow({
        width: 1120,
        height: 820,
        minWidth: 720,
        minHeight: 520,
        show: false,
        title: filename,
        autoHideMenuBar: true,
        webPreferences: {
          plugins: true,
          nodeIntegration: false,
          contextIsolation: true,
        },
      });
      const cleanup = () => {
        try { fs.unlinkSync(filePath); } catch {}
        try { fs.rmdirSync(previewDir); } catch {}
      };
      previewWindow.once("closed", cleanup);
      await previewWindow.loadURL(pathToFileURL(filePath).href);
      previewWindow.show();
      return { ok: true };
    } catch (e) {
      try {
        if (previewWindow && !previewWindow.isDestroyed()) previewWindow.destroy();
      } catch {}
      if (previewDir) {
        try {
          for (const entry of fs.readdirSync(previewDir)) fs.unlinkSync(path.join(previewDir, entry));
          fs.rmdirSync(previewDir);
        } catch {}
      }
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });

  ipcMain.handle("cfapp:copy-image", async (_event, payload) => {
    try {
      const base64 = payload && payload.base64;
      if (!base64 || typeof base64 !== "string") {
        return { ok: false, error: "missing base64" };
      }
      const image = nativeImage.createFromBuffer(Buffer.from(base64, "base64"));
      if (image.isEmpty()) return { ok: false, error: "invalid PNG image" };
      clipboard.writeImage(image);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });

  // Save an export (PNG/PDF) under the OS temp dir and open with the default
  // app (browser for PDF, image viewer / browser for PNG).
  // Save export: native Save dialog (custom path + filename), then open with
  // the OS default app (browser / image viewer).
  ipcMain.handle("cfapp:save-export", async (_event, payload) => {
    try {
      const base64 = payload && payload.base64;
      const defaultName = (payload && (payload.defaultName || payload.filename)) || "export.bin";
      if (!base64 || typeof base64 !== "string") {
        return { ok: false, error: "missing base64" };
      }
      const safeDefault = String(defaultName)
        .replace(/[\\/]/g, "-")
        .replace(/[\x00-\x1f]/g, "")
        .slice(0, 180) || "export.bin";

      const filters = Array.isArray(payload && payload.filters) && payload.filters.length
        ? payload.filters
        : [{ name: "All files", extensions: ["*"] }];

      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const result = await dialog.showSaveDialog(win, {
        title: "导出题面",
        defaultPath: path.join(app.getPath("documents"), safeDefault),
        filters,
        properties: ["showOverwriteConfirmation", "createDirectory"],
      });
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      let filePath = result.filePath;
      const ext = path.extname(safeDefault);
      if (ext && !path.extname(filePath)) filePath = filePath + ext;

      fs.writeFileSync(filePath, Buffer.from(base64, "base64"));
      // Open asynchronously — shell.openPath can hang for a long time waiting
      // on the default browser/viewer, which left the renderer stuck on
      // "正在打开…". Return as soon as the file is written.
      setImmediate(() => {
        shell.openPath(filePath).then((errMsg) => {
          if (errMsg) {
            shell.openExternal("file://" + filePath).catch(() => {});
          }
        }).catch(() => {
          shell.openExternal("file://" + filePath).catch(() => {});
        });
      });
      return { ok: true, path: filePath };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });


}
registerIpcHandlers();

app.whenReady().then(async () => {
  registerIpcHandlers();
  // Drop the default File/Edit/View/Window menubar — this is a single-page
  // app and the Chromium menu offers nothing useful (and clutters the chrome).
  // Note: clearing the app menu also removes Chromium's built-in edit
  // context menu; attachEditContextMenu restores cut/copy/paste for inputs
  // and for CF <webview> guests (see web-contents-created below).
  try { Menu.setApplicationMenu(null); } catch {}

  // Cover the main window and every <webview> guest page.
  app.on("web-contents-created", (_event, contents) => {
    attachEditContextMenu(contents);
    try {
      contents.on("did-attach-webview", (_e, guestContents) => {
        attachEditContextMenu(guestContents);
      });
    } catch {}
  });

  startBun();
  try {
    await waitForPort(PORT);
  } catch (e) {
    console.error(`[cfapp] ${e.message}`);
    app.quit();
    return;
  }
  attachCookieSync();
  // Purge stale cf_clearance BEFORE the window opens so webview doesn't
  // send a cookie issued under an older UA (which would trigger a CF loop).
  // This is a purely local cookie-jar operation (no network), so it's cheap.
  await purgeStaleClearance();
  await syncCfCookiesToFile();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (bunProc && !bunProc.killed) bunProc.kill("SIGTERM");
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  if (bunProc && !bunProc.killed) bunProc.kill("SIGTERM");
});

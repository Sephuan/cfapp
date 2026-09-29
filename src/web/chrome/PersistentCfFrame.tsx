import React, { useEffect, useImperativeHandle, useRef } from "react";
import { isElectronApp, type CfFrameHandle } from "../shared";
import { frameZoomStorageKey, readStoredZoom, writeStoredZoom } from "../zoom";

// Persistent CF frame. Two implementations behind one API:
//   • Electron build → <webview> (its own renderer process, persist:cf
//     partition, setZoomFactor for zoom). This is the original path.
//   • Browser build  → <iframe> pointed at the same-origin /cf/ reverse proxy
//     (see src/server-lib/cf-proxy.ts). Browsers refuse to iframe
//     codeforces.com directly (X-Frame-Options), so the proxy serves it from
//     our origin. Same-origin means the parent can drive the iframe directly
//     (history nav, reload, code injection) without postMessage.
//
// `PersistentCfFrame` picks the implementation once at mount based on whether
// the Electron preload bridge (window.cfapp) is present.

const isElectron = isElectronApp;

// Map a codeforces.com URL to the local same-origin proxy path (/cf/…).
// Non-CF or already-proxied URLs pass through unchanged.
function toProxyUrl(u: string): string {
  try {
    if (u.startsWith("/cf/")) return u;
    const parsed = new URL(u, "https://codeforces.com");
    if (!/(^|\.)codeforces\.com$/i.test(parsed.hostname)) return u;
    return `/cf/${parsed.pathname.replace(/^\/+/, "")}${parsed.search}${parsed.hash}`;
  } catch {
    return u;
  }
}

type SubmitDispatchEvent = { attemptId: number; receivedAt: number };

type FrameProps = {
  url: string | null;
  active: boolean;
  reloadKey: number;
  zoomStorageId: string;
  embedded?: boolean;
  onNavStateChange?: () => void;
  onUrlChange?: (url: string) => void;
  onSubmitDispatched?: (event: SubmitDispatchEvent) => void;
  onSourceCodeExtracted?: (code: string) => void;
};

// ---------- Electron: <webview> ----------
const WebviewFrame = React.forwardRef<CfFrameHandle, FrameProps>(
  function WebviewFrame({ url, active, reloadKey, zoomStorageId, embedded = false, onNavStateChange, onUrlChange, onSubmitDispatched, onSourceCodeExtracted }, ref) {
  const wvRef = useRef<any>(null);
  const zoomKey = frameZoomStorageKey(zoomStorageId);
  const zoomRef = useRef<number>(readStoredZoom(zoomKey));
  const onSubmitDispatchedRef = useRef(onSubmitDispatched);
  onSubmitDispatchedRef.current = onSubmitDispatched;

  const applyZoom = (next: number) => {
    const zoom = writeStoredZoom(zoomKey, next);
    zoomRef.current = zoom;
    try { wvRef.current?.setZoomFactor(zoom); } catch {}
  };

  // Re-attach handlers and seed the in-guest Ctrl+wheel zoom shim every time
  // the webview remounts (reloadKey bump) or finishes its first navigation.
  useEffect(() => {
    const wv = wvRef.current;
    if (!wv) return;

    const onDomReady = () => {
      try {
        wv.setZoomFactor(zoomRef.current);
      } catch {}
      // Inject Ctrl+wheel / Ctrl+0/+/- shortcuts into the guest page itself.
      // <webview> guests run in their own renderer process and don't bubble
      // these to the host, so we ride out via console.log with a magic prefix
      // and the host listens via the webview's "console-message" event.
      // Same shim also auto-ticks "Remember me" on /enter so CF issues a
      // ~1-month cookie instead of a session-only one — that's how the user
      // stays logged in across app restarts without re-typing credentials.
      try {
        wv.executeJavaScript(`
          (function(){
            if (!window.__cfappZoomShimInstalled) {
              window.__cfappZoomShimInstalled = true;
              window.addEventListener('wheel', function(e){
                if (!e.ctrlKey) return;
                e.preventDefault();
                console.log('__CFTUI_ZOOM__', e.deltaY < 0 ? 1 : -1);
              }, { passive: false, capture: true });
              window.addEventListener('keydown', function(e){
                if (!(e.ctrlKey || e.metaKey)) return;
                if (e.key === '+' || e.key === '=') { e.preventDefault(); console.log('__CFTUI_ZOOM__', 1); }
                else if (e.key === '-')             { e.preventDefault(); console.log('__CFTUI_ZOOM__', -1); }
                else if (e.key === '0')             { e.preventDefault(); console.log('__CFTUI_ZOOM__', 0); }
              }, true);
            }
            // Auto-tick the Remember-me box when on /enter. The form may
            // hydrate after dom-ready, so retry a few times.
            if (/\\/enter(\\?|$|\\/)/i.test(location.pathname + location.search)) {
              var tries = 0;
              var iv = setInterval(function(){
                tries++;
                var cb = document.querySelector('input[name="remember"]') ||
                         document.querySelector('#remember') ||
                         document.querySelector('input[type="checkbox"][name*="remember" i]');
                if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', {bubbles:true})); clearInterval(iv); }
                else if (tries > 20) clearInterval(iv);
              }, 250);
            }
          })();
        `).catch(() => {});
      } catch {}
      let timer1: ReturnType<typeof setTimeout> | null = null;
      let timer2: ReturnType<typeof setTimeout> | null = null;
      let isAlive = true;

      if (onSourceCodeExtracted) {
        const extractScript = `
          (function(){
            var el = document.querySelector('#program-source-text');
            if (!el) return null;
            var lis = el.querySelectorAll('li');
            if (lis && lis.length > 0) {
              var lines = [];
              for (var i = 0; i < lis.length; i++) {
                var t = lis[i].textContent || '';
                lines.push(t.replace(/\\r\\n?/g, '').replace(/\\n/g, ''));
              }
              return lines.join('\\n');
            }
            return el.textContent || el.innerText || '';
          })()
        `;
        const runExtract = () => {
          if (!isAlive || !wv || !wv.isConnected) return;
          try {
            const promise = wv.executeJavaScript(extractScript);
            if (promise && typeof promise.then === "function") {
              promise
                .then((res: any) => {
                  if (isAlive && typeof res === "string" && res.trim().length > 0) {
                    onSourceCodeExtracted(res);
                  }
                })
                .catch(() => {});
            }
          } catch {
            // Webview detached or not ready; safely ignore
          }
        };
        runExtract();
        timer1 = setTimeout(runExtract, 400);
        timer2 = setTimeout(runExtract, 1000);
      }
      try { (window as any).cfapp?.syncLogin?.().catch(() => {}); } catch {}
      try { onUrlChange?.(wv.getURL?.() || url || ""); } catch {}
      onNavStateChange?.();
    };

    const onNavigate = (event: any) => {
      try { (window as any).cfapp?.syncLogin?.().catch(() => {}); } catch {}
      try { onUrlChange?.(event?.url || wv.getURL?.() || ""); } catch {}
      onNavStateChange?.();
    };
    const onNewWindow = (e: any) => {
      e.preventDefault();
      if (e.url) {
        try { wv.loadURL(e.url); } catch {}
      }
    };
    const onConsole = (e: any) => {
      const msg: string = e?.message || "";
      const submit = msg.match(/^__CFAPP_SUBMIT_DISPATCHED__\s+(\d+)$/);
      if (submit) {
        const attemptId = Number(submit[1]);
        if (Number.isSafeInteger(attemptId) && attemptId > 0) {
          onSubmitDispatchedRef.current?.({ attemptId, receivedAt: Date.now() });
        }
        return;
      }
      // Catch the zoom signal from the in-guest shim.
      const m = msg.match(/^__CFTUI_ZOOM__\s+(-?\d+)/);
      if (!m) return;
      const dir = Number(m[1]);
      if (dir === 0) {
        applyZoom(1);
      } else {
        applyZoom(zoomRef.current * (dir > 0 ? 1.1 : 1 / 1.1));
      }
    };

    wv.addEventListener("dom-ready", onDomReady);
    wv.addEventListener("did-navigate", onNavigate);
    wv.addEventListener("did-navigate-in-page", onNavigate);
    wv.addEventListener("new-window", onNewWindow);
    wv.addEventListener("console-message", onConsole);
    return () => {
      wv.removeEventListener("dom-ready", onDomReady);
      wv.removeEventListener("did-navigate", onNavigate);
      wv.removeEventListener("did-navigate-in-page", onNavigate);
      wv.removeEventListener("new-window", onNewWindow);
      wv.removeEventListener("console-message", onConsole);
    };
    // `url` is in the deps because the <webview> only renders once url is
    // non-null (see `if (!url) return null` below). Without url here, this
    // effect runs once at mount when wvRef is still null, bails early, and the
    // dom-ready listener that installs the in-guest zoom shim never attaches —
    // so Ctrl+wheel / Ctrl-+/- inside the CF page silently does nothing.
  }, [reloadKey, onNavStateChange, onUrlChange, url]);

  useImperativeHandle(ref, () => ({
    back: () => { try { wvRef.current?.goBack(); } catch {} },
    forward: () => { try { wvRef.current?.goForward(); } catch {} },
    canGoBack: () => { try { return !!wvRef.current?.canGoBack(); } catch { return false; } },
    canGoForward: () => { try { return !!wvRef.current?.canGoForward(); } catch { return false; } },
    reload: () => { try { wvRef.current?.reload(); } catch {} },
    loadURL: (u: string) => { try { wvRef.current?.loadURL(u); } catch {} },
    injectCode: async (code: string, problemIndex: string, langId?: number, autoSubmit = false, attemptId?: number) => {
      // Best-effort: paste the user's code into CF's submission textarea.
      // Runs in the guest page so it can poke #sourceCodeTextArea / Codemirror.
      try {
        if (autoSubmit && (!Number.isSafeInteger(attemptId) || attemptId! <= 0)) return false;
        const literal = JSON.stringify(code);
        const idx = JSON.stringify(problemIndex);
        const lid = langId != null ? String(langId) : "";
        const injected = await wvRef.current?.executeJavaScript(`
          (function(){
            var code = ${literal};
            var idx = ${idx};
            var langId = ${JSON.stringify(lid)};
            var autoSubmit = ${autoSubmit ? "true" : "false"};
            var attemptId = ${JSON.stringify(attemptId ?? null)};
            var filled = false;
            // Fill problem dropdown if present.
            try {
              var pd = document.querySelector('select[name="submittedProblemIndex"]');
              if (pd) {
                for (var i=0; i<pd.options.length; i++) {
                  if (pd.options[i].value === idx) { pd.selectedIndex = i; pd.dispatchEvent(new Event('change', {bubbles:true})); break; }
                }
              }
            } catch(e){}
            // Fill language dropdown if langId provided.
            if (langId) {
              try {
                var ls = document.querySelector('select[name="programTypeId"]');
                if (ls) {
                  for (var i=0; i<ls.options.length; i++) {
                    if (ls.options[i].value === langId) { ls.selectedIndex = i; ls.dispatchEvent(new Event('change', {bubbles:true})); break; }
                  }
                }
              } catch(e){}
            }
            // 1) plain textarea
            var ta = document.querySelector('#sourceCodeTextarea, #sourceCodeTextArea, textarea[name="source"]');
            if (ta) {
              var nat = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
              nat.call(ta, code);
              ta.dispatchEvent(new Event('input', {bubbles:true}));
              ta.dispatchEvent(new Event('change', {bubbles:true}));
              filled = true;
            }
            // 2) ACE editor (CF uses it for the in-page code editor)
            try {
              if (window.ace && document.querySelector('.ace_editor')) {
                var ed = window.ace.edit(document.querySelector('.ace_editor'));
                ed.setValue(code, -1);
                filled = true;
              }
            } catch(e){}
            // 3) Codemirror fallback
            try {
              var cmEl = document.querySelector('.CodeMirror');
              if (cmEl && cmEl.CodeMirror) { cmEl.CodeMirror.setValue(code); filled = true; }
            } catch(e){}
            if (autoSubmit && filled) {
              // Keep the complete Codeforces page visible in the modal. The
              // real page owns the Turnstile iframe/layout; cropping it into a
              // synthetic mini-form breaks Cloudflare's challenge renderer.
              var focusVerification = function() {
                var target = document.querySelector('.turnstile-container, .cf-turnstile');
                if (!target) return false;
                try { target.scrollIntoView({ block: 'center', inline: 'center' }); } catch(e) { target.scrollIntoView(); }
                return true;
              };
              focusVerification();
              if (window.__cfappVerifyFocusTimer) clearInterval(window.__cfappVerifyFocusTimer);
              var focusTries = 0;
              window.__cfappVerifyFocusTimer = setInterval(function() {
                focusTries++;
                focusVerification();
                if (focusTries >= 12) clearInterval(window.__cfappVerifyFocusTimer);
              }, 250);
              // The bridge is attempt-scoped. A validation retry or a future
              // injection in the same document must not keep an old attempt ID,
              // stale submitted flag, or stale polling timer alive.
              if (window.__cfappSubmitBridgeAttemptId !== attemptId) {
                if (window.__cfappSubmitPoll) clearInterval(window.__cfappSubmitPoll);
                window.__cfappSubmitBridgeAttemptId = attemptId;
                window.__cfappAutoSubmittedAttemptId = null;
                var submitNow = function(token) {
                  var hidden = document.querySelector('input[name="turnstileToken"]');
                  if (hidden && token) hidden.value = token;
                  var button = document.querySelector('#singlePageSubmitButton');
                  if (window.__cfappAutoSubmittedAttemptId === attemptId || !hidden || !hidden.value || !button) return false;
                  window.__cfappAutoSubmittedAttemptId = attemptId;
                  var didDispatch = false;
                  var observeDispatch = function() { didDispatch = true; };
                  try {
                    button.addEventListener('click', observeDispatch, true);
                    // Follow the exact path a manual click uses so CF's own
                    // click/submit handlers and validation still run.
                    button.click();
                  } catch(e) {
                    window.__cfappAutoSubmittedAttemptId = null;
                    return false;
                  } finally {
                    button.removeEventListener('click', observeDispatch, true);
                  }
                  if (!didDispatch) {
                    window.__cfappAutoSubmittedAttemptId = null;
                    return false;
                  }
                  // Notify only after dispatch unwinds; host treats this as
                  // "click dispatched", never as proof CF accepted the form.
                  console.log('__CFAPP_SUBMIT_DISPATCHED__ ' + attemptId);
                  return true;
                };
                var originalSuccess = window.onTurnstileSuccess;
                window.onTurnstileSuccess = function(token) {
                  if (typeof originalSuccess === 'function') originalSuccess.apply(this, arguments);
                  submitNow(token || '');
                };
                var tries = 0;
                window.__cfappSubmitPoll = setInterval(function() {
                  tries++;
                  var token = document.querySelector('input[name="turnstileToken"]');
                  if (token && token.value && submitNow(token.value)) {
                    clearInterval(window.__cfappSubmitPoll);
                    window.__cfappSubmitPoll = null;
                  } else if (tries > 1200) {
                    clearInterval(window.__cfappSubmitPoll);
                    window.__cfappSubmitPoll = null;
                  }
                }, 250);
              }
            }
            return filled;
          })();
        `);
        return !!injected;
      } catch { return false; }
    },
    setZoom: (z: number) => applyZoom(z),
    getZoom: () => zoomRef.current,
    zoomIn:  () => applyZoom(zoomRef.current * 1.1),
    zoomOut: () => applyZoom(zoomRef.current / 1.1),
    zoomReset: () => applyZoom(1),
    getWebview: () => wvRef.current,
    extractCode: async () => {
      try {
        const wv = wvRef.current;
        if (!wv || !wv.isConnected) return null;
        const code = await wv.executeJavaScript(`
          (function() {
            var el = document.querySelector('#program-source-text');
            if (!el) return null;
            var lis = el.querySelectorAll('li');
            if (lis && lis.length > 0) {
              var lines = [];
              for (var i = 0; i < lis.length; i++) {
                var t = lis[i].textContent || '';
                lines.push(t.replace(/\\r\\n?/g, '').replace(/\\n/g, ''));
              }
              return lines.join('\\n');
            }
            return el.textContent || el.innerText || '';
          })()
        `);
        return typeof code === "string" && code.trim().length > 0 ? code : null;
      } catch {
        return null;
      }
    },
  }), []);

  if (!url) return null;
  return (
    <webview
      key={reloadKey}
      ref={wvRef}
      src={url}
      partition="persist:cf"
      {...({ allowpopups: "true" } as any)}
      style={{
        display: active ? "flex" : "none",
        position: embedded ? "relative" : "fixed",
        top: embedded ? undefined : 64,
        left: embedded ? undefined : 0,
        right: embedded ? undefined : 0,
        bottom: embedded ? undefined : 56,
        width: embedded ? "100%" : "100vw",
        height: embedded ? "100%" : "calc(100vh - 64px - 56px)",
        border: "none",
        background: "var(--surface)",
      }}
    />
  );
});

// ---------- Browser: <iframe> via same-origin /cf/ proxy ----------
const IframeFrame = React.forwardRef<CfFrameHandle, FrameProps>(
  function IframeFrame({ url, active, reloadKey, zoomStorageId, embedded = false, onNavStateChange, onUrlChange, onSubmitDispatched, onSourceCodeExtracted }, ref) {
  const ifRef = useRef<HTMLIFrameElement>(null);
  const zoomKey = frameZoomStorageKey(zoomStorageId);
  const zoomRef = useRef<number>(readStoredZoom(zoomKey));
  const onSubmitDispatchedRef = useRef(onSubmitDispatched);
  onSubmitDispatchedRef.current = onSubmitDispatched;

  // Same-origin: the proxied doc is served from our own origin, so we can
  // reach into contentWindow directly. Guard everything in try/catch in case
  // a page momentarily reports a foreign origin (shouldn't, but be safe).
  const win = () => {
    try { return ifRef.current?.contentWindow ?? null; } catch { return null; }
  };
  const doc = () => {
    try { return ifRef.current?.contentDocument ?? null; } catch { return null; }
  };

  useEffect(() => {
    const el = ifRef.current;
    if (!el) return;
    const onLoad = () => {
      // Apply the current zoom to the freshly loaded document.
      try { if (ifRef.current) ifRef.current.style.zoom = String(zoomRef.current); } catch {}
      try { onUrlChange?.(win()?.location.href || el.src || ""); } catch {}
      if (onSourceCodeExtracted) {
        try {
          const pre = doc()?.querySelector('#program-source-text');
          if (pre) {
            const lis = pre.querySelectorAll('li');
            let text = '';
            if (lis && lis.length > 0) {
              text = Array.from(lis)
                .map((li) => (li.textContent || '').replace(/\r\n?/g, '').replace(/\n/g, ''))
                .join('\n');
            } else {
              text = pre.textContent || (pre as any).innerText || '';
            }
            if (text.trim().length > 0) onSourceCodeExtracted(text);
          }
        } catch {}
      }
      onNavStateChange?.();
    };
    el.addEventListener("load", onLoad);
    return () => el.removeEventListener("load", onLoad);
  }, [reloadKey, onNavStateChange, onUrlChange]);

  const applyZoom = (z: number) => {
    const zoom = writeStoredZoom(zoomKey, z);
    zoomRef.current = zoom;
    try { if (ifRef.current) ifRef.current.style.zoom = String(zoom); } catch {}
  };

  useImperativeHandle(ref, () => ({
    back: () => { try { win()?.history.back(); } catch {} },
    forward: () => { try { win()?.history.forward(); } catch {} },
    // The browser doesn't expose reliable can-go-back for an iframe's own
    // history; the topbar drives back/forward off the app history stack, so
    // report false and let those buttons reflect app nav (matches app.tsx).
    canGoBack: () => false,
    canGoForward: () => false,
    reload: () => { try { win()?.location.reload(); } catch { if (ifRef.current) ifRef.current.src = ifRef.current.src; } },
    loadURL: (u: string) => { if (ifRef.current) ifRef.current.src = toProxyUrl(u); },
    injectCode: async (code: string, problemIndex: string, langId?: number, autoSubmit = false, attemptId?: number) => {
      // Same-origin: reach into the iframe document directly (mirrors the
      // webview's executeJavaScript payload).
      try {
        if (autoSubmit && (!Number.isSafeInteger(attemptId) || attemptId! <= 0)) return false;
        const d = doc();
        const w = win() as any;
        if (!d) return false;
        let filled = false;
        const pd = d.querySelector('select[name="submittedProblemIndex"]') as HTMLSelectElement | null;
        if (pd) {
          for (let i = 0; i < pd.options.length; i++) {
            if (pd.options[i]!.value === problemIndex) { pd.selectedIndex = i; pd.dispatchEvent(new Event("change", { bubbles: true })); break; }
          }
        }
        if (langId != null) {
          const ls = d.querySelector('select[name="programTypeId"]') as HTMLSelectElement | null;
          if (ls) {
            const lid = String(langId);
            for (let i = 0; i < ls.options.length; i++) {
              if (ls.options[i]!.value === lid) { ls.selectedIndex = i; ls.dispatchEvent(new Event("change", { bubbles: true })); break; }
            }
          }
        }
        const ta = d.querySelector('#sourceCodeTextarea, #sourceCodeTextArea, textarea[name="source"]') as HTMLTextAreaElement | null;
        if (ta) {
          const nat = Object.getOwnPropertyDescriptor((w?.HTMLTextAreaElement ?? HTMLTextAreaElement).prototype, "value")?.set;
          if (nat) nat.call(ta, code); else ta.value = code;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
          ta.dispatchEvent(new Event("change", { bubbles: true }));
          filled = true;
        }
        try { if (w?.ace && d.querySelector(".ace_editor")) { w.ace.edit(d.querySelector(".ace_editor")).setValue(code, -1); filled = true; } } catch {}
        try { const cm = d.querySelector(".CodeMirror") as any; if (cm && cm.CodeMirror) { cm.CodeMirror.setValue(code); filled = true; } } catch {}
        if (autoSubmit && filled && w) {
          // Show the real CF document instead of extracting/reparenting the
          // Turnstile row. This mirrors Electron's webview behavior.
          const focusVerification = () => {
            const target = d.querySelector('.turnstile-container, .cf-turnstile') as HTMLElement | null;
            if (!target) return false;
            try { target.scrollIntoView({ block: "center", inline: "center" }); } catch { target.scrollIntoView(); }
            return true;
          };
          focusVerification();
          if (w.__cfappVerifyFocusTimer) w.clearInterval(w.__cfappVerifyFocusTimer);
          let focusTries = 0;
          w.__cfappVerifyFocusTimer = w.setInterval(() => {
            focusTries++;
            focusVerification();
            if (focusTries >= 12) w.clearInterval(w.__cfappVerifyFocusTimer);
          }, 250);
          // Keep bridge state scoped to the current attempt so a same-document
          // validation retry cannot report an older attempt ID.
          if (w.__cfappSubmitBridgeAttemptId !== attemptId) {
            if (w.__cfappSubmitPoll) w.clearInterval(w.__cfappSubmitPoll);
            w.__cfappSubmitBridgeAttemptId = attemptId;
            w.__cfappAutoSubmittedAttemptId = null;
            const submitNow = (token = "") => {
              const hidden = d.querySelector('input[name="turnstileToken"]') as HTMLInputElement | null;
              if (hidden && token) hidden.value = token;
              const button = d.querySelector("#singlePageSubmitButton") as HTMLInputElement | null;
              if (w.__cfappAutoSubmittedAttemptId === attemptId || !hidden?.value || !button) return false;
              w.__cfappAutoSubmittedAttemptId = attemptId;
              let didDispatch = false;
              const observeDispatch = () => { didDispatch = true; };
              try {
                button.addEventListener("click", observeDispatch, true);
                // Match a real manual click so CF's own handlers still run.
                button.click();
              } catch {
                w.__cfappAutoSubmittedAttemptId = null;
                return false;
              } finally {
                button.removeEventListener("click", observeDispatch, true);
              }
              if (!didDispatch) {
                w.__cfappAutoSubmittedAttemptId = null;
                return false;
              }
              // Notify after the click dispatch unwinds. The host treats this
              // as dispatched, not as proof that CF accepted the submission.
              if (attemptId != null) onSubmitDispatchedRef.current?.({ attemptId, receivedAt: Date.now() });
              return true;
            };
            const originalSuccess = w.onTurnstileSuccess;
            w.onTurnstileSuccess = function(token: string) {
              if (typeof originalSuccess === "function") originalSuccess.apply(this, arguments);
              submitNow(token || "");
            };
            let tries = 0;
            w.__cfappSubmitPoll = w.setInterval(() => {
              tries++;
              const token = d.querySelector('input[name="turnstileToken"]') as HTMLInputElement | null;
              if (token?.value && submitNow(token.value)) {
                w.clearInterval(w.__cfappSubmitPoll);
                w.__cfappSubmitPoll = null;
              } else if (tries > 1200) {
                w.clearInterval(w.__cfappSubmitPoll);
                w.__cfappSubmitPoll = null;
              }
            }, 250);
          }
        }
        return filled;
      } catch { return false; }
    },
    setZoom: (z: number) => applyZoom(z),
    getZoom: () => zoomRef.current,
    zoomIn:  () => applyZoom(Math.min(5, zoomRef.current * 1.1)),
    zoomOut: () => applyZoom(Math.max(0.25, zoomRef.current / 1.1)),
    zoomReset: () => applyZoom(1),
    getWebview: () => ifRef.current,
    extractCode: async () => {
      try {
        const el = doc()?.querySelector("#program-source-text");
        if (!el) return null;
        const lis = el.querySelectorAll('li');
        let code = '';
        if (lis && lis.length > 0) {
          code = Array.from(lis)
            .map((li) => (li.textContent || '').replace(/\r\n?/g, '').replace(/\n/g, ''))
            .join('\n');
        } else {
          code = el.textContent || (el as any).innerText || '';
        }
        return code.trim().length > 0 ? code : null;
      } catch {
        return null;
      }
    },
  }), []);

  if (!url) return null;
  return (
    <iframe
      key={reloadKey}
      ref={ifRef}
      src={toProxyUrl(url)}
      style={{
        display: active ? "block" : "none",
        position: embedded ? "relative" : "fixed",
        top: embedded ? undefined : 64,
        left: embedded ? undefined : 0,
        right: embedded ? undefined : 0,
        bottom: embedded ? undefined : 56,
        width: embedded ? "100%" : "100vw",
        height: embedded ? "100%" : "calc(100vh - 64px - 56px)",
        border: "none",
        background: "var(--surface)",
      }}
    />
  );
});

export const PersistentCfFrame = React.forwardRef<CfFrameHandle, FrameProps>(
  function PersistentCfFrame(props, ref) {
    return isElectron
      ? <WebviewFrame ref={ref} {...props} />
      : <IframeFrame ref={ref} {...props} />;
  },
);

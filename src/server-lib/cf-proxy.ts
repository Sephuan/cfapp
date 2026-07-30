// Same-origin reverse proxy for codeforces.com, used by the *browser* build
// (the Electron build embeds CF via <webview> and doesn't need this). Browsers
// refuse to <iframe> codeforces.com because CF sends `X-Frame-Options:
// SAMEORIGIN` + a CSP frame-ancestors. Serving the page from our own origin
// under /cf/ sidesteps that: the iframe document's origin becomes localhost,
// same as the app, so the parent can also drive it directly (nav, code inject).
//
// Design (full-path rewrite):
//   - The top-level HTML document is fetched through the existing curl-based
//     jarFetch (bypasses Cloudflare's JA3 check, replays the saved CF cookies).
//   - Framing headers (X-Frame-Options / CSP) are stripped so the browser will
//     render it in an iframe. content-encoding/length are stripped too because
//     curl --compressed already decoded the body.
//   - Navigation targets (<a href>, <form action>) are rewritten to /cf/… so
//     clicks and form submits stay embedded and same-origin.
//   - Static assets (<script>, <link>, <img>) are rewritten to absolute
//     https://codeforces.com/… and load *directly* from CF — those tags aren't
//     CORS-restricted, so there's no need to funnel ~100 files through curl.
//   - A tiny runtime shim patches fetch()/XHR so page-initiated requests to CF
//     (absolute or root-relative, e.g. live standings updates) route back to
//     /cf/… (same-origin, proxied) instead of hitting CF cross-origin (CORS).
//
// Only the browser build ever calls this; the route is wired into both
// server.ts (dev) and server-prod.ts (packaged) so it works either way.

import type { CFConfig } from "../config";
import type { CookieJar } from "../api";
import { jarFetch } from "../api";

const CF_ORIGIN = "https://codeforces.com";
// Matches codeforces.com and any subdomain (www., m1., sta., …).
const CF_HOST_RE = /^(?:[a-z0-9-]+\.)*codeforces\.com$/i;

// Map an incoming /cf/<rest> request path + query to the real CF URL.
export function cfTargetUrl(pathAfterCf: string, search: string): string {
  // pathAfterCf never has a leading slash here; guard anyway.
  const clean = pathAfterCf.replace(/^\/+/, "");
  return `${CF_ORIGIN}/${clean}${search || ""}`;
}

// Resolve a URL found in CF HTML (may be absolute, protocol-relative,
// root-relative, or document-relative) against the page's CF URL, then return
// either a proxied /cf/ path ("nav") or a direct CF absolute URL ("asset").
// Non-CF hosts (youtube, google analytics, cloudflare) are returned unchanged.
export function rewriteUrl(raw: string, pageCfUrl: string, mode: "nav" | "asset"): string {
  const v = raw.trim();
  if (!v) return raw;
  // Leave non-navigable schemes alone.
  if (/^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(v)) return raw;
  let abs: URL;
  try {
    abs = new URL(v, pageCfUrl);
  } catch {
    return raw;
  }
  if (abs.protocol !== "http:" && abs.protocol !== "https:") return raw;
  if (!CF_HOST_RE.test(abs.hostname)) return raw; // external — leave as-is
  if (mode === "asset") {
    // Load directly from CF over https (no proxy, no CORS issue for tags).
    return `${CF_ORIGIN}${abs.pathname}${abs.search}${abs.hash}`;
  }
  // nav: keep it embedded + same-origin.
  return `/cf/${abs.pathname.replace(/^\/+/, "")}${abs.search}${abs.hash}`;
}

// Runtime shim injected as the first <head> script so it patches fetch/XHR
// before any CF script runs. Routes CF-absolute + root-relative requests to
// /cf/ so they stay same-origin (CF sends no CORS headers, so a direct
// cross-origin XHR from localhost would be blocked).
const RUNTIME_SHIM = `<script>(function(){
  if (window.__cfappProxyShim) return; window.__cfappProxyShim = true;
  // CF frame-busts: a script near </body> runs \`if (window.parent.frames.length
  // > 0) window.stop();\`, which aborts the load — in an iframe that leaves the
  // page as a ~20KB skeleton (no standings/table). Neutralize window.stop so the
  // full document parses. We run first in <head>, before that script.
  try { window.stop = function(){}; } catch (e) {}
  var CF = /^https?:\\/\\/(?:[a-z0-9-]+\\.)*codeforces\\.com/i;
  function toProxy(u){
    try {
      if (typeof u !== 'string' || !u) return u;
      if (u.indexOf('/cf/') === 0) return u;
      if (CF.test(u)) return '/cf/' + u.replace(/^https?:\\/\\/[^/]+\\/?/, '');
      if (u.indexOf('//') === 0) { // protocol-relative
        return CF.test('https:' + u) ? '/cf/' + u.replace(/^\\/\\/[^/]+\\/?/, '') : u;
      }
      if (u.charAt(0) === '/' ) return '/cf' + u; // root-relative
      return u;
    } catch (e) { return u; }
  }
  var of = window.fetch;
  if (of) window.fetch = function(input, init){
    try {
      if (typeof input === 'string') input = toProxy(input);
      else if (input && input.url) input = new Request(toProxy(input.url), input);
    } catch (e) {}
    return of.call(this, input, init);
  };
  var xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(){
    try { if (arguments.length > 1) arguments[1] = toProxy(arguments[1]); } catch (e) {}
    return xo.apply(this, arguments);
  };
})();</script>`;

// Headers we must not forward from CF's response to the browser.
const STRIP_RESP_HEADERS = new Set([
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "content-encoding", // curl --compressed already decoded the body
  "content-length",   // wrong after decode + HTML rewrite
  "set-cookie",        // already ingested into the jar; keep CF cookies off localhost
  "strict-transport-security",
]);

// Rewrite a CF HTML document: strip framing, fix links, inject the shim.
async function rewriteHtml(html: string, pageCfUrl: string): Promise<string> {
  const rewriter = new HTMLRewriter()
    .on("a[href], area[href]", { element(el) { const h = el.getAttribute("href"); if (h != null) el.setAttribute("href", rewriteUrl(h, pageCfUrl, "nav")); } })
    .on("form[action]", { element(el) { const a = el.getAttribute("action"); if (a != null) el.setAttribute("action", rewriteUrl(a, pageCfUrl, "nav")); } })
    .on("link[href]", { element(el) { const h = el.getAttribute("href"); if (h != null) el.setAttribute("href", rewriteUrl(h, pageCfUrl, "asset")); } })
    .on("script[src]", { element(el) { const s = el.getAttribute("src"); if (s != null) el.setAttribute("src", rewriteUrl(s, pageCfUrl, "asset")); } })
    .on("img[src]", { element(el) { const s = el.getAttribute("src"); if (s != null) el.setAttribute("src", rewriteUrl(s, pageCfUrl, "asset")); } })
    .on("img[srcset], source[srcset]", { element(el) {
      const ss = el.getAttribute("srcset");
      if (ss != null) el.setAttribute("srcset", ss.replace(/(^|,\s*)(\S+)/g, (_m, sep, u) => sep + rewriteUrl(u, pageCfUrl, "asset")));
    } })
    .on("source[src]", { element(el) { const s = el.getAttribute("src"); if (s != null) el.setAttribute("src", rewriteUrl(s, pageCfUrl, "asset")); } })
    // Inject the shim as the very first thing in <head>.
    .on("head", { element(el) { el.prepend(RUNTIME_SHIM, { html: true }); } });
  let out = await rewriter.transform(new Response(html)).text();
  // Neutralize CF's frame-busting script. A block near </body> runs
  //   if (window.parent.frames.length > 0) { window.stop(); }
  // which aborts the parse when embedded, leaving a ~20KB skeleton. Overriding
  // window.stop from the shim proved unreliable (assigning to the native method
  // silently no-ops in Chrome), so defang the *condition* in the served text:
  // rewrite `window.parent.frames.length > 0` (and the .length===0 sibling CF
  // sometimes emits) to a constant so the guard never fires.
  out = out.replace(/window\.parent\.frames\.length\s*>\s*0/g, "false")
           .replace(/window\.parent\.frames\.length\s*(===?)\s*0/g, "true");
  return out;
}

// Main entry: proxy one /cf/* request. `pathAfterCf` is everything after
// "/cf/" (no leading slash). Returns a Response ready to send to the browser.
export async function proxyCf(
  req: Request,
  pathAfterCf: string,
  jar: CookieJar,
  config: CFConfig,
): Promise<Response> {
  const reqUrl = new URL(req.url);
  const target = cfTargetUrl(pathAfterCf, reqUrl.search);

  // Forward method + body + a mapped Referer/Content-Type for form POSTs.
  const method = req.method.toUpperCase();
  const fwdHeaders: Record<string, string> = {};
  const ct = req.headers.get("content-type");
  if (ct) fwdHeaders["Content-Type"] = ct;
  const ref = req.headers.get("referer");
  if (ref) {
    try {
      const rp = new URL(ref).pathname.replace(/^\/cf\//, "");
      fwdHeaders["Referer"] = cfTargetUrl(rp, new URL(ref).search);
    } catch {}
  }
  const xrw = req.headers.get("x-requested-with");
  if (xrw) fwdHeaders["X-Requested-With"] = xrw;

  let body: string | undefined;
  if (method !== "GET" && method !== "HEAD") {
    body = await req.text();
  }

  let cfResp: Response;
  try {
    cfResp = await jarFetch(jar, target, { method, headers: fwdHeaders, body }, config);
  } catch (e: any) {
    return new Response(`CF proxy error: ${e?.message ?? e}`, { status: 502 });
  }

  // Rebuild headers, dropping the ones that would break framing / decoding.
  const outHeaders = new Headers();
  cfResp.headers.forEach((value, key) => {
    if (!STRIP_RESP_HEADERS.has(key.toLowerCase())) outHeaders.set(key, value);
  });

  const respCt = cfResp.headers.get("content-type") || "";
  if (respCt.includes("text/html")) {
    const html = await cfResp.text();
    const finalUrl = (cfResp as Response & { url?: string }).url || target;
    const rewritten = await rewriteHtml(html, finalUrl);
    outHeaders.set("content-type", "text/html; charset=utf-8");
    return new Response(rewritten, { status: cfResp.status, headers: outHeaders });
  }

  // Non-HTML (XHR JSON, data endpoints): pass the body through untouched.
  return new Response(cfResp.body, { status: cfResp.status, headers: outHeaders });
}

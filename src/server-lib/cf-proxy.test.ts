// Pins the URL-mapping behavior of the same-origin CF reverse proxy:
//  - navigation links (mode "nav") become same-origin /cf/ paths so clicks and
//    form submits stay embedded;
//  - static assets (mode "asset") become direct https://codeforces.com URLs so
//    the browser loads them without going through the proxy;
//  - non-CF hosts and non-navigable schemes pass through untouched;
//  - cfTargetUrl reconstructs the real CF URL from a /cf/ sub-path + query.
import { test, expect, describe } from "bun:test";
import { rewriteUrl, cfTargetUrl } from "./cf-proxy";

const PAGE = "https://codeforces.com/contest/2244/standings";

describe("rewriteUrl — nav", () => {
  test("root-relative CF link → /cf/ path", () => {
    expect(rewriteUrl("/contest/2244/submit", PAGE, "nav")).toBe("/cf/contest/2244/submit");
  });
  test("absolute CF link → /cf/ path, query preserved", () => {
    expect(rewriteUrl("https://codeforces.com/problemset?tag=dp", PAGE, "nav"))
      .toBe("/cf/problemset?tag=dp");
  });
  test("protocol-relative CF link → /cf/ path", () => {
    expect(rewriteUrl("//codeforces.com/profile/tourist", PAGE, "nav"))
      .toBe("/cf/profile/tourist");
  });
  test("document-relative link resolves against the page URL", () => {
    // resolves to https://codeforces.com/contest/2244/standings/… then /cf/-maps
    expect(rewriteUrl("friends", PAGE, "nav")).toBe("/cf/contest/2244/friends");
  });
});

describe("rewriteUrl — asset", () => {
  test("protocol-relative CF asset → direct absolute https", () => {
    expect(rewriteUrl("//codeforces.com/s/123/css/style.css", PAGE, "asset"))
      .toBe("https://codeforces.com/s/123/css/style.css");
  });
  test("root-relative CF asset → direct absolute https", () => {
    expect(rewriteUrl("/scripts/abc/en/options.js", PAGE, "asset"))
      .toBe("https://codeforces.com/scripts/abc/en/options.js");
  });
});

describe("rewriteUrl — pass-through", () => {
  test("external host is left unchanged (nav)", () => {
    const g = "https://www.googletagmanager.com/gtag/js?id=UA-1";
    expect(rewriteUrl(g, PAGE, "nav")).toBe(g);
  });
  test("external host is left unchanged (asset)", () => {
    const y = "https://www.youtube.com/embed/x";
    expect(rewriteUrl(y, PAGE, "asset")).toBe(y);
  });
  test("non-navigable schemes untouched", () => {
    expect(rewriteUrl("data:image/png;base64,AAAA", PAGE, "asset")).toBe("data:image/png;base64,AAAA");
    expect(rewriteUrl("mailto:a@b.c", PAGE, "nav")).toBe("mailto:a@b.c");
    expect(rewriteUrl("javascript:void(0)", PAGE, "nav")).toBe("javascript:void(0)");
    expect(rewriteUrl("#top", PAGE, "nav")).toBe("#top");
  });
  test("codeforces subdomains are treated as CF", () => {
    expect(rewriteUrl("https://m1.codeforces.com/x", PAGE, "nav")).toBe("/cf/x");
  });
  test("look-alike host is NOT treated as CF", () => {
    const evil = "https://codeforces.com.evil.test/x";
    expect(rewriteUrl(evil, PAGE, "nav")).toBe(evil);
  });
});

describe("cfTargetUrl", () => {
  test("rebuilds the real CF URL from sub-path + query", () => {
    expect(cfTargetUrl("contest/2244/standings", "?page=2"))
      .toBe("https://codeforces.com/contest/2244/standings?page=2");
  });
  test("tolerates a leading slash and empty query", () => {
    expect(cfTargetUrl("/enter", "")).toBe("https://codeforces.com/enter");
  });
});

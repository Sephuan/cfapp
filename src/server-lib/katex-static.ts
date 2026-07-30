// Serve KaTeX CSS/fonts from node_modules (dev + packaged). Same-origin so the
// UI does not depend on jsDelivr for formula styling.
import { existsSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

function katexDistRoot(): string {
  // src/server-lib → repo root → node_modules/katex/dist
  // Works for both Bun.ts under src/ and packaged layout where node_modules
  // is next to the app root (electron-builder packs node_modules/katex).
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "node_modules", "katex", "dist"),
    join(here, "..", "node_modules", "katex", "dist"),
    join(process.cwd(), "node_modules", "katex", "dist"),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, "katex.min.css"))) return c;
  }
  return candidates[0]!;
}

function safeName(name: string): boolean {
  return !!name && !name.includes("..") && !name.includes("/") && !name.includes("\\");
}

function mime(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "css") return "text/css; charset=utf-8";
  if (ext === "woff2") return "font/woff2";
  if (ext === "woff") return "font/woff";
  if (ext === "ttf") return "font/ttf";
  if (ext === "js" || ext === "mjs") return "application/javascript";
  return "application/octet-stream";
}

export function katexAsset(relPath: string): Response | null {
  // relPath: "katex.min.css" or "fonts/KaTeX_Main-Regular.woff2"
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean);
  if (!parts.length || parts.some((p) => !safeName(p))) return null;
  const root = katexDistRoot();
  const filePath = join(root, ...parts);
  // path.startsWith guard is unreliable with mixed separators; re-join check:
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath);
  // Rewrite relative font urls so they resolve under /vendor/katex/fonts/.
  if (parts[parts.length - 1]!.endsWith(".css")) {
    const css = raw.toString("utf8").replace(
      /url\((['"]?)(fonts\/[^'")]+)\1\)/g,
      "url($1/vendor/katex/$2$1)",
    );
    return new Response(css, {
      headers: {
        "content-type": mime(parts[parts.length - 1]!),
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  }
  return new Response(new Uint8Array(raw), {
    headers: {
      "content-type": mime(parts[parts.length - 1]!),
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}

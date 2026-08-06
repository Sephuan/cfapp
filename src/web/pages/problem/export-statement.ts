// Export the *rendered* problem statement.
//
// PNG  — single live-node raster via html-to-image at a sharp 3× scale.
// Copy — the same PNG render goes directly to the image clipboard.
// PDF  — Electron: Chromium printToPDF (vector text, small, smooth to scroll).
//         Browser: window.print() to the system print dialog (Save as PDF).
//
// Both paths yield to the event loop and toggle CSS so chrome is hidden; work
// still takes a moment but the UI can paint a busy state first.

import { getFontEmbedCSS, toPng } from "html-to-image";

export type ExportKind = "copy" | "png" | "pdf";

export type ExportTarget = {
  root: HTMLElement;
  basename: string;
  onProgress?: (msg: string) => void;
};

/** Hide share / auto-tr / submit chrome while rasterising. */
export const EXPORTING_CLASS = "cfapp-exporting";
/** Hide everything except the export root for print / printToPDF. */
export const PRINTING_CLASS = "cfapp-printing";

function safeBasename(raw: string): string {
  const s = raw
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return s || "problem";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Prefer Electron: native Save dialog (path + name), then open the file. */
async function openOrDownload(
  blob: Blob,
  filename: string,
  filters?: { name: string; extensions: string[] }[],
): Promise<"saved" | "canceled"> {
  const saveExport = window.cfapp?.saveExport ?? window.cfapp?.openExport;
  if (saveExport) {
    const base64 = await blobToBase64(blob);
    const res = await saveExport({
      base64,
      defaultName: filename,
      filename, // back-compat
      filters,
    });
    if (res?.canceled) return "canceled";
    if (res?.ok) return "saved";
    console.warn("[cfapp] saveExport failed, falling back to download:", res?.error);
  }
  downloadBlob(blob, filename);
  try {
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch {}
  return "saved";
}

export async function copyPngBlob(blob: Blob): Promise<void> {
  const nativeCopy = window.cfapp?.copyImage;
  if (nativeCopy) {
    const result = await nativeCopy({ base64: await blobToBase64(blob) });
    if (result?.ok) return;
    console.warn("[cfapp] native image copy failed, falling back to Clipboard API:", result?.error);
  }

  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("image clipboard unavailable");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}


function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head ?? "")?.[1] ?? "application/octet-stream";
  const bin = atob(b64 ?? "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function previewPdfBlob(blob: Blob, filename: string): Promise<void> {
  if (window.cfapp?.previewPdf) {
    const result = await window.cfapp.previewPdf({
      base64: await blobToBase64(blob),
      defaultName: filename,
    });
    if (result?.ok) return;
    throw new Error(result?.error || "PDF preview failed");
  }

  const url = URL.createObjectURL(blob);
  const preview = window.open(url, "_blank");
  if (!preview) {
    URL.revokeObjectURL(url);
    throw new Error("PDF preview was blocked");
  }
  try { preview.opener = null; } catch {}
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}

function visibleBackground(element: HTMLElement): string | null {
  const color = getComputedStyle(element).backgroundColor.trim();
  return color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)" ? color : null;
}

/** Resolve the current light/dark card background without changing its theme. */
function captureBackground(root: HTMLElement): string {
  return visibleBackground(root)
    ?? visibleBackground(document.body)
    ?? visibleBackground(document.documentElement)
    ?? (document.documentElement.dataset.theme === "dark" ? "#1e1a14" : "#ffffff");
}

const fontEmbedCache = new Map<string, Promise<string>>();

function fontSignature(): string {
  const style = getComputedStyle(document.documentElement);
  const roles = ["--font-body", "--font-statement", "--font-display", "--font-code", "--font-cjk-label"];
  const fontCount = Number((document as any).fonts?.size ?? 0);
  return `${fontCount}|${roles.map((role) => style.getPropertyValue(role).trim()).join("|")}`;
}

function cachedFontEmbedCss(root: HTMLElement): Promise<string> {
  const key = fontSignature();
  const cached = fontEmbedCache.get(key);
  if (cached) return cached;
  const pending = getFontEmbedCSS(root, { preferredFontFormat: "woff2" }).catch((error) => {
    fontEmbedCache.delete(key);
    throw error;
  });
  fontEmbedCache.set(key, pending);
  return pending;
}

/** Let React paint the busy spinner before heavy sync work. */
function yieldToUi(): Promise<void> {
  return new Promise((r) => {
    requestAnimationFrame(() => {
      setTimeout(r, 0);
    });
  });
}

async function waitFonts(): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((document as any).fonts?.ready) await (document as any).fonts.ready;
  } catch {}
  await yieldToUi();
}

/** Fixed 3× CSS pixels; do not cap or downscale long statements. */
const PNG_PIXEL_RATIO = 3;

function nodeFilter(node: HTMLElement): boolean {
  if (!node || node.nodeType !== 1) return true;
  const el = node as HTMLElement;
  if (el.classList?.contains("problem-share")) return false;
  if (el.classList?.contains("auto-trigger")) return false;
  if (el.classList?.contains("sel-toolbar")) return false;
  if (el.classList?.contains("tr-popover")) return false;
  if (el.classList?.contains("problem-export-skip")) return false;
  if (el.classList?.contains("cf-tr-close")) return false;
  if (el.classList?.contains("cf-tr-toggle")) return false;
  if (el.classList?.contains("cf-tr-retry")) return false;
  if (el.classList?.contains("copy")) return false;
  return true;
}

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** Freeze the viewport without changing overflow/layout used by html-to-image. */
function lockPageScroll(): () => void {
  const x = window.scrollX;
  const y = window.scrollY;
  const prevent = (event: Event) => event.preventDefault();
  const preventKey = (event: KeyboardEvent) => {
    if (SCROLL_KEYS.has(event.key)) event.preventDefault();
  };
  let restoring = false;
  const restorePosition = () => {
    if (restoring || (window.scrollX === x && window.scrollY === y)) return;
    restoring = true;
    window.scrollTo(x, y);
    restoring = false;
  };

  window.addEventListener("wheel", prevent, { passive: false, capture: true });
  window.addEventListener("touchmove", prevent, { passive: false, capture: true });
  window.addEventListener("keydown", preventKey, true);
  window.addEventListener("scroll", restorePosition, true);
  return () => {
    window.removeEventListener("wheel", prevent, true);
    window.removeEventListener("touchmove", prevent, true);
    window.removeEventListener("keydown", preventKey, true);
    window.removeEventListener("scroll", restorePosition, true);
    window.scrollTo(x, y);
  };
}

function beginExportChrome(): () => void {
  const html = document.documentElement;
  const unlockScroll = lockPageScroll();
  html.classList.add(EXPORTING_CLASS);
  // Also clear any leftover print class from a prior aborted export.
  html.classList.remove(PRINTING_CLASS);
  const collapsed = Array.from(document.querySelectorAll(".cf-tr-collapsed"));
  for (const el of collapsed) el.classList.remove("cf-tr-collapsed");
  return () => {
    html.classList.remove(EXPORTING_CLASS);
    html.classList.remove(PRINTING_CLASS);
    for (const el of collapsed) el.classList.add("cf-tr-collapsed");
    unlockScroll();
  };
}

function beginPrintChrome(root: HTMLElement): () => void {
  const html = document.documentElement;
  const unlockScroll = lockPageScroll();
  html.classList.add(PRINTING_CLASS);
  html.classList.remove(EXPORTING_CLASS);
  root.setAttribute("data-print-root", "1");
  const collapsed = Array.from(document.querySelectorAll(".cf-tr-collapsed"));
  for (const el of collapsed) el.classList.remove("cf-tr-collapsed");
  return () => {
    html.classList.remove(PRINTING_CLASS);
    html.classList.remove(EXPORTING_CLASS);
    root.removeAttribute("data-print-root");
    for (const el of collapsed) el.classList.add("cf-tr-collapsed");
    unlockScroll();
  };
}

export async function renderStatementPng(target: ExportTarget): Promise<Blob> {
  const progress = target.onProgress;
  progress?.("preparing");
  const restore = beginExportChrome();
  let dataUrl: string;
  try {
    await yieldToUi();
    progress?.("fonts");
    await waitFonts();
    const fontEmbedCSS = await cachedFontEmbedCss(target.root);
    void target.root.offsetHeight;
    await yieldToUi();

    progress?.("raster");
    const root = target.root;
    const background = captureBackground(root);
    dataUrl = await toPng(root, {
      cacheBust: true,
      pixelRatio: PNG_PIXEL_RATIO,
      backgroundColor: background,
      filter: nodeFilter,
      fontEmbedCSS,
      style: { backgroundColor: background } as Partial<CSSStyleDeclaration>,
    });
    await yieldToUi();
  } finally {
    // Restore UI *before* the Save dialog so .auto-trigger is never left
    // hidden if the dialog is canceled / app focus changes.
    restore();
  }
  return dataUrlToBlob(dataUrl!);
}

export async function exportStatementPng(target: ExportTarget): Promise<void> {
  const blob = await renderStatementPng(target);
  await yieldToUi();
  target.onProgress?.("save");
  await openOrDownload(blob, `${safeBasename(target.basename)}.png`, [
    { name: "PNG image", extensions: ["png"] },
  ]);
}

export async function copyStatementPng(target: ExportTarget): Promise<void> {
  if (!window.cfapp?.copyImage) {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      throw new Error("image clipboard unavailable");
    }
    // Start clipboard.write during the click gesture. Chromium accepts a
    // promised PNG and waits for the expensive rasterisation to finish.
    const blobPromise = renderStatementPng(target);
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })]);
      target.onProgress?.("copy");
      return;
    } catch (error) {
      await blobPromise.catch(() => {});
      throw error;
    }
  }
  const blob = await renderStatementPng(target);
  await yieldToUi();
  target.onProgress?.("copy");
  await copyPngBlob(blob);
}

async function exportPdfElectron(target: ExportTarget): Promise<boolean> {
  const printToPdf = window.cfapp?.printToPdf;
  if (!printToPdf) return false;

  const progress = target.onProgress;
  progress?.("preparing");
  const restore = beginPrintChrome(target.root);
  let pdfB64: string;
  try {
    await yieldToUi();
    progress?.("fonts");
    await waitFonts();
    void target.root.offsetHeight;
    // Give Chromium a couple frames to apply print CSS before snapshot.
    await yieldToUi();
    await new Promise<void>((r) => setTimeout(r, 50));

    progress?.("print");
    const res = await printToPdf();
    if (!res?.ok || !res.base64) {
      throw new Error(res?.error || "printToPDF failed");
    }
    pdfB64 = res.base64;
  } finally {
    restore();
  }
  await yieldToUi();
  progress?.("open");
  await previewPdfBlob(
    b64ToBlob(pdfB64!, "application/pdf"),
    `${safeBasename(target.basename)}.pdf`,
  );
  return true;
}

async function exportPdfBrowserPrint(target: ExportTarget): Promise<void> {
  const progress = target.onProgress;
  progress?.("preparing");
  const restore = beginPrintChrome(target.root);
  try {
    await yieldToUi();
    progress?.("fonts");
    await waitFonts();
    void target.root.offsetHeight;
    await yieldToUi();
    progress?.("print");
    // System dialog — user picks "Save as PDF". Returns after dialog closes.
    await new Promise<void>((resolve) => {
      const done = () => {
        window.removeEventListener("afterprint", done);
        resolve();
      };
      window.addEventListener("afterprint", done);
      // Fallback if afterprint never fires (some embeds).
      setTimeout(done, 120_000);
      window.print();
    });
  } finally {
    restore();
  }
}

export async function exportStatementPdf(target: ExportTarget): Promise<void> {
  // Prefer native PDF in Electron; fall back to print dialog if IPC is missing
  // (stale main process / packaged binary without the handler) or fails.
  if (window.cfapp?.printToPdf) {
    try {
      await exportPdfElectron(target);
      return;
    } catch (e: any) {
      const msg = String(e?.message ?? e ?? "");
      // Old Electron main still running: no print-to-pdf handler yet.
      if (!/No handler registered|not a function|no window/i.test(msg)) {
        throw e;
      }
      console.warn("[cfapp] printToPdf unavailable, falling back to print dialog:", msg);
    }
  }
  await exportPdfBrowserPrint(target);
}

export async function exportStatement(kind: ExportKind, target: ExportTarget): Promise<void> {
  if (kind === "copy") return copyStatementPng(target);
  if (kind === "png") return exportStatementPng(target);
  return exportStatementPdf(target);
}

import { useEffect, useRef, useState, type RefObject } from "react";
import { useLang, t } from "../../i18n";
import { exportStatement, type ExportKind } from "./export-statement";

export function ShareExportButton(props: {
  targetRef: RefObject<HTMLElement | null>;
  basename: string;
}) {
  const [lang] = useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const busyRef = useRef(false);
  busyRef.current = !!busy;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      // Always allow closing the menu — never trap the user on "正在打开…".
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        // If export is still running in the background, leave it; just clear
        // the sticky busy chrome when they dismiss.
        if (busyRef.current) {
          setBusy(null);
          setPhase(null);
        }
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setBusy(null);
        setPhase(null);
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const phaseLabel = (p: string | null): string => {
    if (!p) return t(lang, "prob.share.working");
    if (p === "preparing") return t(lang, "prob.share.phase.prep");
    if (p === "fonts") return t(lang, "prob.share.phase.fonts");
    if (p === "raster") return t(lang, "prob.share.phase.raster");
    if (p === "copy") return t(lang, "prob.share.phase.copy");
    if (p === "print") return t(lang, "prob.share.phase.print");
    if (p === "save") return t(lang, "prob.share.phase.save");
    if (p === "open") return t(lang, "prob.share.phase.open");
    return t(lang, "prob.share.working");
  };

  const run = async (kind: ExportKind) => {
    const el = props.targetRef.current;
    if (!el) {
      setErr(t(lang, "prob.share.err"));
      return;
    }
    setErr(null);
    setBusy(kind);
    setPhase("preparing");
    // Browser image clipboard permission must be requested in the original
    // click gesture. Other export paths can yield twice to paint busy chrome.
    if (kind !== "copy") {
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    }
    // Hard timeout so the menu never sticks forever if IPC hangs.
    let timedOut = false;
    const watchdog = window.setTimeout(() => {
      timedOut = true;
      setErr(t(lang, "prob.share.err"));
      setBusy(null);
      setPhase(null);
      setOpen(false);
    }, 120_000);
    try {
      await exportStatement(kind, {
        root: el,
        basename: props.basename,
        onProgress: (msg) => {
          if (!timedOut) setPhase(msg);
        },
      });
      if (!timedOut) {
        // Close immediately on success — don't wait for the OS to finish
        // opening the file in the external viewer.
        setOpen(false);
      }
    } catch (e: any) {
      if (!timedOut) {
        const msg = String(e?.message ?? e ?? "");
        if (/canceled|cancelled/i.test(msg)) {
          setOpen(false);
        } else {
          setErr(kind === "copy" ? t(lang, "prob.share.copyErr") : (e?.message || t(lang, "prob.share.err")));
        }
      }
    } finally {
      window.clearTimeout(watchdog);
      setBusy(null);
      setPhase(null);
    }
  };

  return (
    <div className="problem-share" ref={rootRef}>
      <button
        type="button"
        className="problem-share-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t(lang, "prob.share")}
        aria-label={t(lang, "prob.share")}
        disabled={!!busy}
        onClick={() => {
          if (busy) {
            // Second click on the share icon aborts the sticky busy state.
            setBusy(null);
            setPhase(null);
            setOpen(false);
            return;
          }
          setOpen((v) => !v);
          setErr(null);
        }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="M8.59 13.51 15.42 17.49" />
          <path d="M15.41 6.51 8.59 10.49" />
        </svg>
      </button>
      {open && (
        <div className="problem-share-menu" role="menu">
          <div className="problem-share-menu-title">{t(lang, "prob.share.menu")}</div>
          <button
            type="button"
            role="menuitem"
            className="problem-share-item"
            disabled={!!busy}
            onClick={() => void run("copy")}
          >
            {busy === "copy" ? phaseLabel(phase) : t(lang, "prob.share.copy")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="problem-share-item"
            disabled={!!busy}
            onClick={() => void run("png")}
          >
            {busy === "png" ? phaseLabel(phase) : t(lang, "prob.share.png")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="problem-share-item"
            disabled={!!busy}
            onClick={() => void run("pdf")}
          >
            {busy === "pdf" ? phaseLabel(phase) : t(lang, "prob.share.pdf")}
          </button>
          {busy && (
            <div className="problem-share-hint">{t(lang, "prob.share.hint")}</div>
          )}
          {err && <div className="problem-share-err">{err}</div>}
        </div>
      )}
    </div>
  );
}

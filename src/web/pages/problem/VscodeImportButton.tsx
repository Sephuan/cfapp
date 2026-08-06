import { useEffect, useRef, useState } from "react";
import { useLang, t } from "../../i18n";

/**
 * "Send this problem to the VSCode Codeforces Judge extension" — the sibling
 * of ShareExportButton in the statement title row.
 *
 * Renders nothing unless the feature is switched on in Settings, so a user
 * without the VSCode extension never sees a button that cannot work.
 *
 * The root deliberately carries the `problem-share` class: statement export
 * (PNG/PDF) and printing both strip `.problem-share` from the captured tree,
 * so reusing it keeps this button out of exported statements for free.
 */

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "ok" }
  | { kind: "err"; text: string };

const CLEAR_MS = 3200;

export function VscodeImportButton(props: {
  enabled: boolean;
  contestId: number;
  contestName?: string;
  index: string;
  problemName?: string;
  title?: string;
  timeLimit?: string;
  memoryLimit?: string;
  samples: { input: string; output: string }[];
}) {
  const [lang] = useLang();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear the transient result banner, and never leave a timer behind when the
  // user navigates to another problem mid-send.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const settle = (next: Status) => {
    setStatus(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus({ kind: "idle" }), CLEAR_MS);
  };

  if (!props.enabled) return null;

  const send = async () => {
    if (status.kind === "sending") return;
    setStatus({ kind: "sending" });
    try {
      const r = await fetch("/api/vscode-import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contestId: props.contestId,
          contestName: props.contestName,
          index: props.index,
          name: props.problemName,
          title: props.title,
          timeLimit: props.timeLimit,
          memoryLimit: props.memoryLimit,
          samples: props.samples,
        }),
      });
      const data = await r.json().catch(() => ({}) as any);
      if (r.ok && data?.ok) {
        settle({ kind: "ok" });
        return;
      }
      // "refused" is the one failure with a real remedy, so it gets its own
      // sentence instead of a bare error string the user can't act on.
      settle({
        kind: "err",
        text: data?.code === "refused"
          ? t(lang, "prob.vscode.refused")
          : `${t(lang, "prob.vscode.err")}${data?.error ? `: ${data.error}` : ""}`,
      });
    } catch (e: any) {
      settle({ kind: "err", text: e?.message || t(lang, "prob.vscode.err") });
    }
  };

  const busy = status.kind === "sending";
  const label = busy
    ? t(lang, "prob.vscode.sending")
    : status.kind === "ok"
      ? t(lang, "prob.vscode.ok")
      : t(lang, "prob.vscode");

  return (
    <div className="problem-share problem-vscode">
      <button
        type="button"
        className="problem-share-btn"
        title={label}
        aria-label={label}
        disabled={busy}
        onClick={() => void send()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v10" />
          <path d="m8.5 9.5 3.5 3.5 3.5-3.5" />
          <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </svg>
      </button>
      {status.kind !== "idle" && (
        <div className={`problem-vscode-status ${status.kind}`} role="status">
          {status.kind === "err" ? status.text : label}
        </div>
      )}
    </div>
  );
}

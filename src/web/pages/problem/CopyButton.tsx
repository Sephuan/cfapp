import { useState } from "react";

export function CopyButton({ text, label, title }: { text: string; label?: string; title?: string }) {
  const [done, setDone] = useState(false);
  const handleCopy = async () => {
    let success = false;
    try {
      await navigator.clipboard.writeText(text);
      success = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        success = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {}
    }
    if (success) {
      setDone(true);
      setTimeout(() => setDone(false), 1200);
    }
  };

  return (
    <button type="button" className="copy" onClick={handleCopy} title={title ?? "Copy to clipboard"}>
      {done ? "copied" : label ?? "copy"}
    </button>
  );
}


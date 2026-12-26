import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../i18n/i18n.ts";
import { errorText, useApp } from "./state.tsx";

/** Everything copied by this button is a password or lies next to one, so it leaves the clipboard after a minute. */
export function CopyButton({ value, label, text, className = "tb-icon" }: { value: string; label?: string; text?: string; className?: string }) {
  const { ui, bm } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1100);
    return () => clearTimeout(timer);
  }, [done]);
  const copy = () => bm.desktop.copySecret(value).then(() => setDone(true), (e) => ui.toast(errorText(e)));
  return (
    <button type="button" className={className} aria-label={text ? undefined : label} title={text ? undefined : label} onClick={copy}>
      {done ? <Check size={14} /> : <Copy size={14} />}{text && (done ? t("copied") : text)}
    </button>
  );
}

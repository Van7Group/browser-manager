import { useState } from "react";
import { CopyButton } from "../app/copy.tsx";
import { t } from "../i18n/i18n.ts";

const CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=[]{}";

export function generate(length: number): string {
  const limit = 256 - (256 % CHARS.length); // an even choice
  let made = "";
  while (made.length < length) for (const n of crypto.getRandomValues(new Uint8Array(length * 2))) if (n < limit && made.length < length) made += CHARS[n % CHARS.length];
  return made;
}

export function Generator() {
  const [length, setLength] = useState(16), [made, setMade] = useState("");
  return (
    <div className="gen">
      <label>{t("gen.length")}: <b>{length}</b><input type="range" min={8} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} /></label>
      <input className="field" readOnly value={made} aria-label={t("nav.generator")} placeholder={t("gen.hint")} onFocus={(e) => e.target.select()} />
      <div className="note-acts"><button className="btn small" onClick={() => setMade(generate(length))}>{t("gen.make")}</button>{made && <CopyButton className="btn small" value={made} text={t("copy")} />}</div>
    </div>
  );
}

import { useApp, type Look } from "../app/state.tsx";
import { LANG_NAMES, LANGS, t, type Lang } from "../i18n/i18n.ts";

export function ModePicker() {
  const { look, setLook } = useApp();
  return (
    <div className="seg">
      {(["system", "light", "dark"] as Look["mode"][]).map((mode) => (
        <button key={mode} type="button" className={look.mode === mode ? "on" : ""} aria-pressed={look.mode === mode} onClick={() => setLook({ mode })}>{t(`mode.${mode}`)}</button>
      ))}
    </div>
  );
}

export function LangPicker({ className = "field" }: { className?: string }) {
  const { look, setLook } = useApp();
  return (
    <select className={className} aria-label={t("set.lang")} value={look.lang} onChange={(e) => setLook({ lang: e.target.value as Lang })}>
      {LANGS.map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
    </select>
  );
}

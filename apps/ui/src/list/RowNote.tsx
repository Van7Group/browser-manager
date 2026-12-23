import { useEffect, useRef, useState } from "react";
import { unsaved } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";

/** A note edited right in its line: Enter or leaving saves, Esc takes the change back, Shift Enter starts a new line. */
export function RowNote({ value, name, onSave }: { value: string; name: string; onSave: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null), now = useRef({ text, value, onSave, busy: null as Promise<boolean> | null });
  Object.assign(now.current, { text, value, onSave });
  const editing = text !== null;

  const finish = () => {
    const n = now.current;
    if (n.busy) return n.busy;
    if (n.text === null) return Promise.resolve(true);
    if (n.text === n.value) { setText(null); return Promise.resolve(true); }
    // When it cannot be saved the text stays in the field.
    n.busy = n.onSave(n.text.trim() ? n.text : "").then((done) => { n.busy = null; if (done) setText(null); return done; });
    return n.busy;
  };
  useEffect(() => {
    if (!editing) return;
    box.current?.focus();
    unsaved.add(finish);
    return () => void unsaved.delete(finish);
  }, [editing]); // eslint-disable-line -- everything new is read from the ref
  useEffect(() => {
    if (!box.current) return;
    box.current.style.height = "auto";
    box.current.style.height = `${box.current.scrollHeight + 2}px`;
  }, [text]);

  if (!editing) return <button type="button" className={`note${value ? "" : " blank"}`} title={value || t("note.add")} aria-label={t("note.of", { name })} onClick={() => setText(value)}>{value || t("note.blank")}</button>;
  return (
    <textarea ref={box} className="note-edit" rows={1} maxLength={20_000} value={text} aria-label={t("note.of", { name })} onChange={(e) => setText(e.target.value)} onBlur={() => void finish()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void finish(); }
        if (e.key === "Escape") { e.preventDefault(); setText(null); }
      }} />
  );
}

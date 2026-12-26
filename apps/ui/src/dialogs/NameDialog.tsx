import { useState } from "react";
import { t } from "../i18n/i18n.ts";
import { Modal, useFirstFocus, useGuard } from "./Modal.tsx";

/** One text field. Stays open when saving fails. */
export function NameDialog({ title, label = t("name"), value = "", max = 80, onSave, close }: {
  title: string; label?: string; value?: string; max?: number; onSave: (name: string) => Promise<unknown>; close: () => void;
}) {
  const [name, setName] = useState(value);
  const field = useFirstFocus<HTMLInputElement>();
  useGuard(name !== value);
  const save = async () => {
    if (!name.trim()) return field.current?.focus();
    if ((await onSave(name.trim())) !== undefined) close();
  };
  return (
    <Modal title={title} onSubmit={save} actions={<>
      <button type="button" className="btn" onClick={close}>{t("cancel")}</button>
      <button className="btn primary">{t("ok.save")}</button>
    </>}>
      <label>{label}<input className="field" ref={field} value={name} maxLength={max} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
    </Modal>
  );
}

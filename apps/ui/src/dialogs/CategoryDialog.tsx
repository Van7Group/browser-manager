import { ImageOff, ImagePlus } from "lucide-react";
import { useState } from "react";
import type { Category } from "@browser-manager/core";
import { Dots, Letter, TILES, tileColor } from "../app/parts.tsx";
import { useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";
import { pickIcon } from "../sidebar/icon.ts";
import { Modal, useFirstFocus, useGuard } from "./Modal.tsx";

export function CategoryDialog({ category: c, close, onMade }: { category: Category | null; close: () => void; onMade?: (made: Category) => void }) {
  const { api, act, data, bm } = useApp();
  const [name, setName] = useState(c?.name ?? ""), [icon, setIcon] = useState(c?.icon ?? null), [error, setError] = useState("");
  const field = useFirstFocus<HTMLInputElement>();
  const [color, setColor] = useState(c?.color || tileColor(c?.sortOrder ?? data.categories.length));
  const [first] = useState(color);
  useGuard(name !== (c?.name ?? "") || icon !== (c?.icon ?? null) || color !== first);
  const removable = icon !== null && (!bm.hosted || icon.startsWith("data:")); // the present server keeps a picture for good
  const save = async () => {
    if (!name.trim()) return field.current?.focus();
    const done = await act(c ? api.updateCategory(c.id, { name: name.trim(), ...(icon !== c.icon && { icon }), ...(color !== first && { color }) }) : api.createCategory({ name: name.trim(), color, icon }));
    if (!done) return;
    close();
    if (!c) onMade?.(done);
  };
  return (
    <Modal title={t(c ? "cat.edit" : "cat.new")} onSubmit={save} actions={<>
      <button type="button" className="btn" onClick={close}>{t("cancel")}</button>
      <button className="btn primary">{t("ok.save")}</button>
    </>}>
      <label>{t("name")}<input className="field" ref={field} value={name} maxLength={80} placeholder="Claude, Work…" onChange={(e) => setName(e.target.value)} /></label>
      <div className="icon-row">
        <Letter category={{ id: "", folderId: null, sortOrder: 0, name: name || "?", color, icon }} size={36} />
        <button type="button" className="btn" onClick={() => pickIcon((next) => { setError(next ? "" : t("cat.iconBad")); if (next) setIcon(next); })}><ImagePlus size={15} />{t("cat.icon")}</button>
        {removable && <button type="button" className="btn" onClick={() => setIcon(null)}><ImageOff size={15} />{t("cat.iconOff")}</button>}
      </div>
      <div className="icon-row" role="group" aria-label={t("cat.color")}><Dots value={color} colors={TILES} onPick={setColor} /></div>
      <p className="err" role="alert">{error}</p>
    </Modal>
  );
}

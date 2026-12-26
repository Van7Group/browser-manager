import { Search } from "lucide-react";
import { useState } from "react";
import type { Category } from "@browser-manager/core";
import { Avatar } from "../app/parts.tsx";
import { isOpen, useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";
import { matches } from "../list/matches.ts";
import { Modal, useFirstFocus, useGuard } from "./Modal.tsx";

export function Assign({ category, close }: { category: Category; close: () => void }) {
  const { api, act, data, running, workspace } = useApp();
  const [before] = useState(() => new Set(data.profiles.filter((p) => p.categoryIds.includes(category.id)).map((p) => p.id)));
  const [ids, setIds] = useState(before);
  const [query, setQuery] = useState("");
  const field = useFirstFocus<HTMLInputElement>();
  useGuard(ids.size !== before.size || [...ids].some((id) => !before.has(id)));
  const visible = data.profiles.filter((p) => matches(query, p));
  const every = visible.length > 0 && visible.every((p) => ids.has(p.id));
  const pick = (id: number, on: boolean) => {
    const next = new Set(ids);
    if (on) next.add(id);
    else next.delete(id);
    setIds(next);
  };
  const save = async () => {
    const present = new Set(data.profiles.map((p) => p.id));
    const done = await act(api.assign(workspace.id, category.id, [...ids].filter((id) => present.has(id))).then(() => true));
    if (done) close();
  };
  return (
    <Modal title={t("cat.members", { name: category.name })} onSubmit={save} actions={<>
      <button type="button" className="btn left" onClick={() => setIds(every ? new Set([...ids].filter((id) => !visible.some((p) => p.id === id))) : new Set([...ids, ...visible.map((p) => p.id)]))}>{t(every ? "cat.nobody" : "cat.all")}</button>
      <button type="button" className="btn" onClick={close}>{t("cancel")}</button>
      <button className="btn primary">{t("ok.saveN", { n: ids.size })}</button>
    </>}>
      <div className="head-search wide"><Search size={14} /><input ref={field} value={query} placeholder={t("list.search")} aria-label={t("list.search")} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} /></div>
      <div className="alist">
        {visible.map((p) => (
          <label className="aitem" key={p.id}>
            <input type="checkbox" checked={ids.has(p.id)} onChange={(e) => pick(p.id, e.target.checked)} />
            <Avatar profile={p} /><span><b>{p.email}</b><small>{p.note}</small></span>
            {running.get(p.id) !== "opening" && isOpen(running.get(p.id)) && <em className="open-now">{t("p.isOpen")}</em>}
          </label>
        ))}
        {!visible.length && <div className="palette-empty">{t("list.none")}</div>}
      </div>
    </Modal>
  );
}

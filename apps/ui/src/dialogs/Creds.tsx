import { Eye, EyeOff, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Category, CredField, CredSet, Profile } from "@browser-manager/core";
import { CopyButton } from "../app/copy.tsx";
import { errorCode, errorText, useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";
import { Modal, useGuard } from "./Modal.tsx";

type Draft = Omit<CredSet, "id"> & { id?: number; key: number; was: string };
const same = (d: Draft) => JSON.stringify([d.label, d.fields]);

/** All password sets of a profile in one category, changed right here and saved together. */
export function Creds({ profile: p, category, close }: { profile: Profile; category: Category; close: () => void }) {
  const { api, act, ui, workspace } = useApp();
  const [sets, setSets] = useState<Draft[] | null>(null), [gone, setGone] = useState<number[]>([]), [error, setError] = useState<unknown>(null), [query, setQuery] = useState("");
  const next = useRef(0), own = workspace.home === null;
  const blank = (label: string): Draft => {
    const fields = [{ name: t("pw.login"), value: "", secret: false }, { name: t("pw.password"), value: "", secret: true }];
    return { key: ++next.current, profileId: p.id, categoryId: category.id, label, fields, was: JSON.stringify([label, fields]) };
  };
  useEffect(() => {
    let left = false;
    api.creds(p.id, category.id).then((all) => {
      if (left) return;
      const list = all.filter((c) => c.categoryId === category.id).map((c): Draft => ({ ...c, key: ++next.current, was: JSON.stringify([c.label, c.fields]) }));
      setSets(list.length || !own ? list : [blank(t("pw.main"))]);
    }, (e) => !left && setError(e));
    return () => void (left = true);
  }, [api, p.id, category.id]); // eslint-disable-line -- read once when the window opens
  const changed = sets?.filter((s) => same(s) !== s.was) ?? [];
  useGuard(changed.length > 0 || gone.length > 0);

  const change = (key: number, patch: Partial<Draft>) => setSets((all) => all!.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const field = (s: Draft, i: number, patch: Partial<CredField>) => change(s.key, { fields: s.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const drop = async (s: Draft) => {
    if (!(await ui.confirm({ title: t("pw.dropAsk"), text: s.label, yes: t("delete") }))) return;
    if (s.id !== undefined) setGone((g) => [...g, s.id!]);
    setSets((all) => all!.filter((x) => x.key !== s.key));
  };
  const save = async () => {
    // What is saved already is marked at once, so another try after an error repeats nothing.
    for (const s of changed) {
      const fields = s.fields.filter((f) => f.name.trim() || f.value).map((f) => ({ ...f, name: f.name.trim() || t("pw.field") }));
      const id = await act(api.saveCred({ ...(s.id !== undefined && { id: s.id }), profileId: p.id, categoryId: category.id, label: s.label.trim() || t("pw.main"), fields }));
      if (id === undefined) return;
      change(s.key, { id, was: same(s) });
    }
    for (const id of gone) {
      if ((await act(api.remove("cred", id).then(() => true, (e) => { if (errorCode(e) === "not-found") return true; throw e; }))) === undefined) return;
      setGone((g) => g.filter((x) => x !== id));
    }
    close();
  };
  return (
    <Modal wide title={category.name} onSubmit={save} actions={<>
      <button type="button" className="btn" onClick={close}>{t("close")}</button>
      {own && sets && <button className="btn primary">{t("ok.save")}</button>}
    </>}>
      <p className="cred-of">{p.email}</p>
      {error !== null && <div className="locked" role="alert"><b>{t("pw.locked")}</b><p>{errorCode(error) === "secrets-locked" ? t("pw.lockedText") : errorText(error)}</p></div>}
      {!sets && error === null && <p className="cred-of" role="status">{t("pw.loading")}</p>}
      {sets?.length === 0 && <p className="cred-of">{t("pw.hasNot")}</p>}
      {sets && sets.length > 2 && <div className="head-search wide"><Search size={14} /><input value={query} placeholder={t("pw.find")} aria-label={t("pw.find")} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} /></div>}
      <fieldset disabled={!own}>
        {sets?.filter((s) => s.label.toLowerCase().includes(query.trim().toLowerCase())).map((s) => (
          <div className="cred-set" key={s.key}>
            <div className="cred-head"><input className="field" value={s.label} maxLength={80} aria-label={t("pw.setName")} placeholder={t("pw.setName")} onChange={(e) => change(s.key, { label: e.target.value })} />
              {sets.length > 1 && <button type="button" className="btn small danger" onClick={() => void drop(s)}>{t("pw.drop")}</button>}</div>
            {s.fields.map((f, i) => {
              const label = t(f.secret ? "pw.show" : "pw.hide", { name: f.name });
              return (
                <div className="cfield" key={i}>
                  <input className="field" value={f.name} maxLength={80} placeholder={t("pw.field")} aria-label={t("pw.fieldName", { n: i + 1 })} onChange={(e) => field(s, i, { name: e.target.value })} />
                  <textarea className={`field${f.secret ? " dots-text" : ""}`} rows={Math.min(6, f.secret ? 1 : f.value.split("\n").length)} value={f.value} maxLength={10_000} aria-label={f.name || t("pw.fieldValue", { n: i + 1 })} autoComplete="off" spellCheck={false} onChange={(e) => field(s, i, { value: e.target.value })} />
                  <button type="button" className="tb-icon" title={label} aria-label={label} onClick={() => field(s, i, { secret: !f.secret })}>{f.secret ? <Eye size={15} /> : <EyeOff size={15} />}</button>
                  <CopyButton value={f.value} label={t("pw.copy", { name: f.name })} />
                  <button type="button" className="tb-icon" title={t("pw.dropField")} aria-label={t("pw.dropField")} onClick={() => change(s.key, { fields: s.fields.filter((_, j) => j !== i) })}><X size={15} /></button>
                </div>
              );
            })}
            <button type="button" className="btn small plain" onClick={() => change(s.key, { fields: [...s.fields, { name: "", value: "", secret: false }] })}><Plus size={14} />{t("pw.addField")}</button>
          </div>
        ))}
        {sets && own && <button type="button" className="btn add-set" onClick={() => { setQuery(""); setSets([...sets, blank(t("pw.setN", { n: sets.length + 1 }))]); }}><Plus size={14} />{t("pw.addSet")}</button>}
      </fieldset>
    </Modal>
  );
}

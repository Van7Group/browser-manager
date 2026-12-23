import { useState } from "react";
import type { Profile } from "@browser-manager/core";
import { useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";
import { Modal, useFirstFocus } from "./Modal.tsx";

const isGoogle = (email: string) => /@(gmail|googlemail)\.com$/i.test(email.trim());

export function ProfileDialog({ profile: p, close }: { profile: Profile | null; close: () => void }) {
  const { api, act, data, workspace, category, setQuery, remove } = useApp();
  const [email, setEmail] = useState(p?.email ?? ""), [kind, setKind] = useState(p?.kind ?? "google"), [error, setError] = useState("");
  const field = useFirstFocus<HTMLInputElement>();
  const own = workspace.home === null;
  const save = async () => {
    const name = email.trim();
    if (!name) return field.current?.focus();
    if (!p && data.profiles.some((x) => x.email.toLowerCase() === name.toLowerCase())) return setError(t("p.known", { name }));
    const done = await act(p ? api.updateProfile(p.id, { email: name, kind }) : api.createProfile({ workspaceId: workspace.id, email: name, kind, categoryIds: category ? [category.id] : [] }));
    if (!done) return;
    if (!p) setQuery("");
    close();
  };
  const drop = async () => {
    if (await remove("profile", p!.id, p!.email, { title: t("p.deleteAsk"), text: t("p.deleteText", { name: p!.email }) })) close();
  };
  return (
    <Modal title={p ? t("p.editTitle", { n: p.id }) : t("nav.new")} onSubmit={save} actions={<>
      {p && own && <button type="button" className="btn danger left" onClick={() => void drop()}>{t("delete")}</button>}
      <button type="button" className="btn" onClick={close}>{t("cancel")}</button>
      <button className="btn primary" disabled={!own}>{t("ok.save")}</button>
    </>}>
      <label>{t("p.email")}<input className="field" ref={field} value={email} maxLength={320} placeholder="name@example.com"
        onChange={(e) => { setEmail(e.target.value); setError(""); if (!p && e.target.value.includes("@")) setKind(isGoogle(e.target.value) || !e.target.value.split("@")[1]!.includes(".") ? "google" : "data"); }} /></label>
      <label>{t("p.kind")}<select className="field" value={kind} onChange={(e) => setKind(e.target.value as Profile["kind"])}>
        <option value="google">{t("p.kindChrome")}</option><option value="data">{t("p.dataLong")}</option>
      </select></label>
      <p className="err" role="alert">{error}</p>
    </Modal>
  );
}

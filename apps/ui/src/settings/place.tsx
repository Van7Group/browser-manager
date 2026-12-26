import { useCallback, useEffect, useState } from "react";
import type { OldFolder, Place } from "@browser-manager/core";
import { Row, Switch } from "../app/parts.tsx";
import { errorCode, useApp } from "../app/state.tsx";
import { t } from "../i18n/i18n.ts";

export const size = (bytes: number) => (bytes >= 1e9 ? `${Math.round(bytes / 1e9)} ${t("unit.GB")}` : `${Math.round(bytes / 1e6)} ${t("unit.MB")}`);

export function usePlace() {
  const { bm: { desktop }, act, ui } = useApp();
  const [place, setPlace] = useState<Place | null>(null);
  const [moving, setMoving] = useState(false);
  const load = useCallback(async () => setPlace((await act(desktop.place())) ?? null), [act, desktop]);
  useEffect(() => void load(), [load]);
  // Settings may be opened again while the profiles are still on their way.
  useEffect(() => {
    if (!place?.moving) return;
    const timer = setTimeout(() => void load(), 1000);
    return () => clearTimeout(timer);
  }, [place, load]);
  const pick = async (opts?: { fresh?: boolean; back?: boolean }): Promise<void> => {
    setMoving(true);
    let known = false;
    const done = await act((opts ? desktop.movePlace(opts) : desktop.movePlace()).catch((e: unknown) => {
      if (errorCode(e) !== "folder-known") throw e;
      known = true;
      return false;
    }));
    if (known && await ui.confirm({ title: t("place.known"), text: t("place.knownText"), yes: t("place.knownYes") })) return pick({ back: true });
    setMoving(false);
    if (done) ui.toast(t("place.done"));
    await load();
  };
  return { place, moving: moving || place?.moving === true, pick };
}

export function FolderRow({ name, keeper: { place, moving, pick } }: { name: string; keeper: ReturnType<typeof usePlace> }) {
  return (
    <Row name={name} desc={moving ? t("place.moving") : place?.dir}>
      <button type="button" className="set-btn" disabled={moving} onClick={() => void pick()}>{t("place.pick")}</button>
    </Row>
  );
}

export function CopyRow() {
  const { bm: { desktop }, act, ui } = useApp();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    if (await act(desktop.saveCopy())) ui.toast(t("copy.done"));
    setBusy(false);
  };
  return <Row name={t("copy.name")} desc={t("copy.text")}><button type="button" className="set-btn" disabled={busy} onClick={() => void save()}>{t("copy.save")}</button></Row>;
}

/** Absent when every folder belongs to a profile. */
export function OldFolders() {
  const { bm: { desktop }, act, ui } = useApp();
  const [list, setList] = useState<OldFolder[]>([]);
  const load = useCallback(async () => setList((await act(desktop.oldFolders())) ?? []), [act, desktop]);
  useEffect(() => void load(), [load]);
  if (!list.length) return null;
  const drop = async ({ id, name, used }: OldFolder) => {
    const what = t("old.folder", { id, size: size(used) });
    if (!(await ui.confirm({ title: t("old.ask"), text: t("old.askText", { name: name ? `${name}. ${what}` : what }), yes: t("old.yes") }))) return;
    await act(desktop.trashFolder(id));
    await load();
  };
  return (
    <>
      <div className="theme-tools"><b>{t("old.title")}</b></div>
      <p className="sub">{t("old.text")}</p>
      <div className="set-group">
        {list.map((f) => {
          const what = t("old.folder", { id: f.id, size: size(f.used) });
          return <Row key={f.id} name={f.name || what} desc={f.name ? what : undefined}><button type="button" className="set-btn" aria-label={`${t("delete")}: ${f.name || what}`} onClick={() => void drop(f)}>{t("delete")}</button></Row>;
        })}
      </div>
    </>
  );
}

/** Absent when this copy of the program cannot start with Windows. */
export function AutostartRow() {
  const { bm: { desktop }, act } = useApp();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => void act(desktop.autostart()).then((v) => setOn(v ?? null)), [act, desktop]);
  if (on === null) return null;
  const change = async (next: boolean) => {
    await act(desktop.setAutostart(next));
    setOn((await act(desktop.autostart())) ?? null); // what Windows really has
  };
  return <Row name={t("set.auto")}><Switch on={on} label={t("set.auto")} onChange={(v) => void change(v)} /></Row>;
}

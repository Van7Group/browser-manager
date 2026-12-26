import { ArrowDown, ArrowUp, GripVertical, KeyRound, List as ListIcon, PencilLine, Plus, RefreshCw, Search, UserPlus, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Profile } from "@browser-manager/core";
import { ColorPick, MARKS } from "../app/Marks.tsx";
import { under } from "../app/Menu.tsx";
import { Avatar, Letter } from "../app/parts.tsx";
import { isBusy, isOpen, useApp } from "../app/state.tsx";
import { Assign } from "../dialogs/Assign.tsx";
import { Creds } from "../dialogs/Creds.tsx";
import { ProfileDialog } from "../dialogs/ProfileDialog.tsx";
import { plural, t } from "../i18n/i18n.ts";
import { ElsewhereBar } from "../settings/devices.tsx";
import { matches } from "./matches.ts";
import { RowNote } from "./RowNote.tsx";

export function SearchBox({ hint }: { hint: string }) {
  const { query, setQuery } = useApp();
  return (
    <div className="head-search">
      <Search size={14} /><input id="search" value={query} placeholder={hint} aria-label={hint} onChange={(e) => setQuery(e.target.value)} />
      {query && <button aria-label={t("list.clear")} onClick={() => { setQuery(""); document.querySelector<HTMLInputElement>("#search")?.focus(); }}><X size={13} /></button>}
    </div>
  );
}

export function List() {
  const app = useApp();
  const { api, act, filter, category, view, shown, query, setQuery, ui } = app;
  const [over, setOver] = useState<number | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [turning, setTurning] = useState(false);
  const dragged = useRef<number | null>(null);
  useEffect(() => setOnly(null), [filter]);

  const noteOf = (p: Profile) => (category ? view?.get(p.id)?.note ?? "" : p.note);
  // Inside a category its own color wins, without one the general color is seen.
  const colorOf = (p: Profile) => (category && view?.get(p.id)?.color) || p.color;
  const isolate = (p: Profile) => category && colorOf(p) && setOnly(only === colorOf(p) ? null : colorOf(p));
  const searching = query.trim() !== "";
  const list = shown?.filter((p) => (!searching || matches(query, p, noteOf(p))) && (!only || colorOf(p) === only)) ?? null;
  const edit = (p: Profile) => ui.open((close) => <ProfileDialog profile={p} close={close} />);
  const add = () => ui.open((close) => (category ? <Assign category={category} close={close} /> : <ProfileDialog profile={null} close={close} />));
  const saveNote = async (p: Profile, text: string) =>
    (await act((category ? api.setCategoryNote(p.id, category.id, text, { clear: !text }) : api.updateProfile(p.id, { note: text }, { clearNote: !text })).then(() => true))) === true;
  const paint = (p: Profile, color: string) => void act<unknown>(category ? api.setCategoryColor(p.id, category.id, color) : api.updateProfile(p.id, { color }));
  const renew = async () => {
    setTurning(true);
    await app.renew();
    setTurning(false);
  };
  const order = (p: Profile, el: Element) => {
    const at = shown!.findIndex((x) => x.id === p.id);
    ui.menu(under(el), [
      ...(at > 0 ? [{ text: t("up"), icon: <ArrowUp size={14} />, run: () => app.step(p.id, -1) }] : []),
      ...(at < shown!.length - 1 ? [{ text: t("down"), icon: <ArrowDown size={14} />, run: () => app.step(p.id, 1) }] : []),
    ]);
  };
  const drop = (e: DragEvent, p: Profile) => {
    e.preventDefault();
    if (dragged.current !== null) app.place(dragged.current, p.id);
    dragged.current = null;
    setOver(null);
  };

  return (
    <div className="card-main">
      <header className="session-head">
        <span className="head-ico">{category ? <Letter category={category} size={26} /> : <ListIcon size={19} />}</span>
        <span className="crumb-title">{category?.name ?? t("nav.all")}</span>
        <span className="count">{list && plural("n.profiles", list.length)}</span>
        <div className="head-right">
          <SearchBox hint={t("list.search")} />
          <button className={`head-icon${turning ? " turning" : ""}`} title={t("list.renew")} aria-label={t("list.renew")} onClick={() => void renew()}><RefreshCw size={16} /></button>
          {app.workspace.home === null && <button className="btn primary" onClick={add}>{category ? <UserPlus size={15} /> : <Plus size={15} />}{t(category ? "cat.pick" : "nav.new")}</button>}
        </div>
      </header>
      <ElsewhereBar />
      {only && <div className="only-bar"><span className="swatch" style={{ background: only }} /><span className="grow">{t("list.only")}</span><button className="btn small" onClick={() => setOnly(null)}>{t("list.showAll")}</button></div>}
      <div className={`list${category ? "" : " no-keys"}`} role="list" key={filter}>
        <div className="cols" aria-hidden><span /><span className="num">#</span><span /><span /><span>{t("p.email")}</span><span>{t("note")}</span></div>
        {list?.map((p) => {
          const color = colorOf(p);
          return (
            <div key={p.id} role="listitem" className={`row${color ? " painted" : ""}${over === p.id ? " over" : ""}`} data-id={p.id} style={color ? { "--mark": color } as object : undefined}
              draggable={!searching && !only && !(document.activeElement instanceof HTMLTextAreaElement)}
              onClick={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); isolate(p); } }}
              onDragStart={(e) => { if ((e.target as Element).closest?.("textarea")) return e.preventDefault(); dragged.current = p.id; e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { if (dragged.current === null) return; e.preventDefault(); if (over !== p.id) setOver(p.id); }}
              onDrop={(e) => drop(e, p)}
              onDragEnd={() => { dragged.current = null; setOver(null); }}>
              {searching || only ? <span className="grip"><GripVertical size={14} /></span>
                // Not a real button: a line is not always dragged by one.
                : <span className="grip" role="button" tabIndex={0} title={t("list.drag")} aria-label={t("order", { name: p.email })} aria-haspopup="menu" onClick={(e) => order(p, e.currentTarget)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); order(p, e.currentTarget); } }}><GripVertical size={14} /></span>}
              <span className="num">#{p.id}</span>
              <ColorPick value={color} colors={MARKS} label={t("p.color", { name: p.email })} onPick={(c) => paint(p, c)} onAlt={() => isolate(p)} />
              <Avatar profile={p} />
              <button type="button" className="who" title={t("p.edit")} onClick={(e) => !e.ctrlKey && edit(p)}><b>{p.email}</b></button>
              <RowNote key={filter} value={noteOf(p)} name={p.email} onSave={(text) => saveNote(p, text)} />
              {category ? <button className={`keys${app.withPasswords.has(p.id) ? " has" : ""}`} title={t(app.withPasswords.has(p.id) ? "pw.has" : "pw.hasNot")} aria-label={t("list.passwords", { name: p.email })} onClick={() => ui.open((close) => <Creds profile={p} category={category} close={close} />)}><KeyRound size={15} /></button> : null}
              <button className="keys pencil" title={t("p.edit")} aria-label={t("p.editOf", { name: p.email })} onClick={() => edit(p)}><PencilLine size={14} /></button>
              <OpenButton profile={p} />
            </div>
          );
        })}
        {list?.length === 0 && <div className="empty">{t(searching ? "list.none" : "list.empty")}<br />{searching ? <button className="btn" onClick={() => setQuery("")}>{t("list.clear")}</button> : null}</div>}
      </div>
    </div>
  );
}

export function OpenButton({ profile: p }: { profile: Profile }) {
  const { running, toggle, workspace, link } = useApp();
  if (p.kind === "data") return <span className="elsewhere" title={t("p.dataLong")}>{t("p.data")}</span>;
  if (workspace.home !== null) return <span className="elsewhere">{t("p.there")}</span>;
  if (link?.fetching.includes(p.id)) return <button className="btn" disabled>{t("p.fetching")}</button>;
  const state = running.get(p.id), open = isOpen(state);
  return (
    <button className={`btn ${open ? "close" : "open"}`} disabled={isBusy(state)} title={state === "app" ? t("p.appOnly") : undefined} onClick={() => toggle(p)}>
      {t(state === "opening" ? "p.opening" : state === "closing" ? "p.closing" : open ? "close" : "p.open")}
    </button>
  );
}

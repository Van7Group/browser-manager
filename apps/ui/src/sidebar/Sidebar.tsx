import { ArrowDown, ArrowUp, ChevronRight, Ellipsis, Folder as FolderIcon, FolderMinus, FolderPlus, HardDrive, House, KeyRound, List as ListIcon, PencilLine, Plus, Settings as SettingsIcon, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Category, Folder } from "@browser-manager/core";
import { swap, under } from "../app/Menu.tsx";
import { Letter } from "../app/parts.tsx";
import { useApp, type Filter, type MenuItem } from "../app/state.tsx";
import { CategoryDialog } from "../dialogs/CategoryDialog.tsx";
import { NameDialog } from "../dialogs/NameDialog.tsx";
import { t } from "../i18n/i18n.ts";
import { Settings } from "../settings/Settings.tsx";
import { Generator } from "./Generator.tsx";

export function Sidebar() {
  const app = useApp();
  const { api, act, ui, data, workspace, look, setLook, filter, setFilter, page, setPage } = app;
  const { folders, categories, profiles } = data;
  const [generator, setGenerator] = useState(false);
  const [notes, setNotes] = useState(0);
  const { hosted } = app.bm;
  const [home, setHome] = useState<number | null>(null);
  useEffect(() => void hosted?.home().then(setHome, () => {}), [hosted]);
  const makeHome = async () => {
    if (!(await ui.confirm({ title: t("link.takeAsk"), text: t("ws.homeText", { name: workspace.name }), yes: t("link.take") }))) return;
    if (await act(hosted!.makeHome(workspace.id).then(() => true))) setHome(workspace.id);
  };
  useEffect(() => {
    let gone = false;
    const load = () => void api.notes(workspace.id).then((l) => !gone && setNotes(l.length), () => {});
    load();
    const stop = api.onChange((scope) => (scope === "notes" || scope === "all") && load());
    return () => { gone = true; stop(); };
  }, [api, workspace.id]);

  type At = { x: number; y: number };
  const withMenu = (name: string, button: ReactNode, onMenu: ((at: At) => void) | undefined, key: string) => onMenu
    ? <div className="with-menu" key={key}>{button}<button type="button" className="tb-icon more" title={t("more", { name })} aria-label={t("more", { name })} aria-haspopup="menu" onClick={(e) => onMenu(under(e.currentTarget))}><Ellipsis size={14} /></button></div>
    : button;
  const steps = <T extends { id: string }>(all: T[], near: T[], one: T, save: (ids: string[]) => Promise<unknown>): MenuItem[] => {
    const at = near.indexOf(one);
    // Neighbours in the same folder change places, everything between them stays.
    const go = (by: 1 | -1) => () => {
      const ids = swap(near, one, by).map((x) => x.id);
      void act(save(all.map((x) => (near.includes(x) ? ids.shift()! : x.id))));
    };
    return [...(at > 0 ? [{ text: t("up"), icon: <ArrowUp size={14} />, run: go(-1) }] : []), ...(at < near.length - 1 ? [{ text: t("down"), icon: <ArrowDown size={14} />, run: go(1) }] : [])];
  };

  const line = (f: Filter, icon: ReactNode, name: string, count: number, onMenu?: (at: { x: number; y: number }) => void) => {
    const active = page === "list" && filter === f;
    return withMenu(name, (
      <button key={f} className={`session-row${active ? " active" : ""}`} aria-current={active || undefined} onClick={() => setFilter(f)}
        onContextMenu={onMenu && ((e) => { e.preventDefault(); e.stopPropagation(); onMenu({ x: e.clientX, y: e.clientY }); })}>
        {icon}<span className="s-title">{name}</span><span className="count">{count}</span>
      </button>
    ), onMenu, f);
  };
  const askName = (title: string, value: string, onSave: (name: string) => Promise<unknown>) =>
    ui.open((close) => <NameDialog title={title} value={value} onSave={(name) => act(onSave(name))} close={close} />);

  const openWorkspace = (id: number) => {
    setLook({ workspace: id });
    setFilter("all");
  };
  const tools: [string, ReactNode, () => void, boolean?][] = [
    [t("place.dir"), <HardDrive size={14} />, () => (hosted ? void act(hosted.chooseFolder!()) : ui.open((close) => <Settings start="place" close={close} />)), hosted?.chooseFolder === null],
    [t("ws.rename"), <PencilLine size={14} />, () => askName(t("ws.rename"), workspace.name, (name) => api.renameWorkspace(workspace.id, name)), workspace.home !== null],
    [t("ws.delete"), <Trash2 size={14} />, () => void app.remove("workspace", workspace.id, workspace.name, { title: t("ws.deleteAsk"), text: t("ws.deleteText", { name: workspace.name, n: profiles.length }) }), data.workspaces.length < 2 || workspace.home !== null],
    [t("ws.new"), <Plus size={14} />, () => askName(t("ws.new"), "", async (name) => openWorkspace((await api.createWorkspace(name)).id) ?? true)],
  ];

  const newCategory = () => ui.open((close) => <CategoryDialog category={null} close={close} onMade={(c) => { setLook({ loose: true }); setTimeout(() => document.getElementById(`cat-${c.id}`)?.scrollIntoView({ block: "center" }), 100); }} />);
  const folderMenu = (f: Folder, at: { x: number; y: number }) => ui.menu(at, [
    ...steps(folders, folders, f, api.reorderFolders),
    { text: t("rename"), icon: <PencilLine size={14} />, run: () => askName(t("folder.rename"), f.name, (name) => api.updateFolder(f.id, { name })) },
    { text: t("folder.delete"), icon: <Trash2 size={14} />, danger: true, run: () => void app.remove("folder", f.id, f.name, { title: t("folder.deleteAsk"), text: t("folder.deleteText", { name: f.name }) }) },
  ]);
  const categoryMenu = (c: Category, at: { x: number; y: number }) => ui.menu(at, [
    { text: t("change"), icon: <PencilLine size={14} />, run: () => ui.open((close) => <CategoryDialog category={c} close={close} />) },
    ...steps(categories, categories.filter((x) => x.folderId === c.folderId), c, api.reorderCategories),
    ...folders.filter((f) => f.id !== c.folderId).map((f): MenuItem => ({ text: t("cat.move", { name: f.name }), icon: <FolderIcon size={14} />, run: () => void act(api.updateCategory(c.id, { folderId: f.id })) })),
    ...(c.folderId ? [{ text: t("cat.out"), icon: <FolderMinus size={14} />, run: () => void act(api.updateCategory(c.id, { folderId: null })) }] : []),
    {
      text: t("delete"), icon: <Trash2 size={14} />, danger: true,
      run: () => void app.remove("category", c.id, c.name, { title: t("cat.deleteAsk"), text: t("cat.deleteText", { name: c.name, n: profiles.filter((p) => p.categoryIds.includes(c.id)).length }) }),
    },
  ]);
  const lines = (list: Category[]) => <div className="proj-sessions">{list.map((c) => <div key={c.id} id={`cat-${c.id}`}>{line(`c:${c.id}`, <Letter category={c} />, c.name, profiles.filter((p) => p.categoryIds.includes(c.id)).length, (at) => categoryMenu(c, at))}</div>)}</div>;
  const group = (key: string, name: string, open: boolean, count: number, flip: () => void, onMenu?: (at: { x: number; y: number }) => void) => withMenu(name, (
    <button className="proj-head" aria-expanded={open} onClick={flip} onContextMenu={(e) => { e.preventDefault(); onMenu?.({ x: e.clientX, y: e.clientY }); }} key={key}>
      <ChevronRight size={14} className={`chev${open ? " open" : ""}`} /><span className="s-title">{name}</span><span className="count">{count}</span>
    </button>
  ), onMenu, key);
  const loose = categories.filter((c) => c.folderId === null);

  return (
    <>
      <select className="field ws-pick" aria-label={t("ws.menu")} value={workspace.id} onChange={(e) => openWorkspace(Number(e.target.value))}>{data.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <div className="ws-tools">{tools.map(([name, icon, run, off]) => <button key={name} className="tb-icon" title={name} aria-label={name} disabled={off} onClick={run}>{icon}</button>)}</div>
      {hosted && home !== null && home !== workspace.id && <button className="btn small ws-home" onClick={() => void makeHome()}><House size={14} />{t("link.take")}</button>}
      {line("all", <span className="session-ico"><ListIcon size={12} /></span>, t("nav.all"), profiles.length)}
      <nav className="side-nav" aria-label={t("categories")}>
        <button onClick={newCategory}><Plus size={15} />{t("cat.new")}</button>
        <button onClick={() => askName(t("folder.new"), "", (name) => api.createFolder({ name }))}><FolderPlus size={15} />{t("folder.new")}</button>
      </nav>
      <nav className="side-scroll" aria-label={t("nav.folders")}>
        {loose.length > 0 && <>{group("loose", t("nav.loose"), look.loose, loose.length, () => setLook({ loose: !look.loose }))}{look.loose && lines(loose)}</>}
        {folders.map((f) => {
          const inside = categories.filter((c) => c.folderId === f.id);
          return <div key={f.id}>{group(f.id, f.name, !f.collapsed, profiles.filter((p) => p.categoryIds.some((id) => inside.some((c) => c.id === id))).length, () => void act(api.updateFolder(f.id, { collapsed: !f.collapsed })), (at) => folderMenu(f, at))}{!f.collapsed && lines(inside)}</div>;
        })}
      </nav>
      <nav className="side-nav side-foot" aria-label="Browser Manager">
        <button className={page === "notes" ? "active" : ""} onClick={() => setPage(page === "notes" ? "list" : "notes")}><StickyNote size={15} /><span className="grow">{t("nav.notes")}</span>{notes > 0 && <span className="count">{notes}</span>}</button>
        <button aria-expanded={generator} onClick={() => setGenerator(!generator)}><KeyRound size={15} />{t("nav.generator")}</button>
        {generator && <Generator />}
        <button onClick={() => ui.open((close) => <Settings start="appearance" close={close} />)}><SettingsIcon size={15} />{t("nav.settings")}</button>
      </nav>
    </>
  );
}

import { Minus, Square, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { ItemKind, Profile } from "@browser-manager/core";
import { Confirm } from "../dialogs/Confirm.tsx";
import { FrameContext, type Frame } from "../dialogs/Modal.tsx";
import { setLang, t } from "../i18n/i18n.ts";
import { List } from "../list/List.tsx";
import { NotesPage } from "../notes/Notes.tsx";
import { Sidebar } from "../sidebar/Sidebar.tsx";
import { UpdateBar } from "../settings/updates.tsx";
import { Menu, swap, type OpenMenu } from "./Menu.tsx";
import { AppProvider, errorCode, errorText, saveAll, isBusy, isOpen, useLink, useRunning, useShown, useStoredData, type AppState, type Bridge, type Dialog, type Filter, type Look, type Ui } from "./state.tsx";

interface Entry extends Frame {
  id: number;
  dialog: Dialog;
  back: Element | null;
}

export function App({ bm }: { bm: Bridge }) {
  const { api, desktop } = bm;
  const [filter, setFilterState] = useState<Filter>("all");
  const [page, setPage] = useState<"list" | "notes">("list");
  const [query, setQuery] = useState("");
  const [stack, setStack] = useState<Entry[]>([]);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [toast, setToast] = useState<{ text: string } | null>(null);
  const [prefersLight, setPrefersLight] = useState(() => window.matchMedia?.("(prefers-color-scheme: light)").matches ?? true);
  const { look, setLook: saveLook, data, failed, retry, refresh, view, withPasswords, categoryId } = useStoredData(api, filter);
  const link = useLink(desktop);
  const { running, avatars, renewAvatars } = useRunning(desktop);
  const shown = useShown(data, filter, view);
  const lastId = useRef(0);

  const ui = useMemo<Ui>(() => {
    const drop = (entry: Entry) => {
      setStack((s) => s.filter((e) => e !== entry));
      // The page under the window becomes active again only after the next drawing.
      setTimeout(() => entry.back instanceof HTMLElement && entry.back.isConnected && entry.back.focus());
    };
    const open = (dialog: Dialog) => {
      const guard: Entry["guard"] = { current: null };
      const entry: Entry = {
        id: ++lastId.current, dialog, guard, back: document.activeElement,
        close: () => {
          if (guard.current?.leave) return guard.current.leave();
          if (!guard.current?.dirty) return drop(entry);
          void confirm({ title: t("leave.ask"), text: t("leave.text"), yes: t("leave.yes") }).then((yes) => yes && drop(entry));
        },
      };
      setMenu(null);
      setStack((s) => [...s, entry]);
      return entry;
    };
    const confirm: Ui["confirm"] = (ask) => new Promise((answer) => {
      const entry = open(() => <Confirm {...ask} onAnswer={(yes) => { drop(entry); answer(yes); }} />);
      entry.close = () => { drop(entry); answer(false); };
    });
    return { open: (dialog) => void open(dialog), confirm, menu: (at, items) => setMenu({ ...at, items, back: document.activeElement }), toast: (text) => setToast({ text }) };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: light)");
    const change = () => setPrefersLight(media.matches);
    media?.addEventListener("change", change);
    return () => media?.removeEventListener("change", change);
  }, []);

  const light = look?.mode === "light" || (look?.mode === "system" && prefersLight);
  if (look) setLang(look.lang);
  useLayoutEffect(() => {
    if (!look) return;
    const root = document.documentElement;
    root.dataset.theme = look.theme;
    root.dataset.mode = light ? "light" : "dark";
    bm.hosted?.frame(light ? "light" : "dark");
  }, [look, light, bm]);

  const act: AppState["act"] = useCallback(async (work) => {
    try {
      return await work;
    } catch (e) {
      if (errorCode(e) === "not-found") void refresh("all");
      ui.toast(errorText(e));
      return undefined;
    }
  }, [refresh, ui]);
  const setLook = useCallback((patch: Partial<Look>) => void act(saveLook(patch)), [act, saveLook]);
  const setFilter = useCallback((f: Filter) => {
    setFilterState(f);
    setPage("list");
    setQuery("");
  }, []);

  const category = data?.categories.find((c) => c.id === categoryId) ?? null;
  const gone = data !== null && categoryId !== null && !category;
  useEffect(() => {
    if (gone) setFilterState("all");
  }, [gone]);

  const reorder = (ids: number[]) => void act(category ? api.reorderInCategory(category.id, ids) : api.reorderProfiles(ids));
  const openProfile = (p: Profile) => desktop.openProfile(p.id).catch(async (e: unknown) => {
    if (errorCode(e) !== "files-away" || link?.role === "guest") throw e; // a connected computer can still give them
    if (await ui.confirm({ title: t("p.anew"), text: t("p.anewText", { name: p.email }), yes: t("p.anewYes") })) await desktop.openProfile(p.id, true);
  });
  const app: AppState | null = !look || !data ? null : {
    bm, api, ui, look, light, setLook, data, act, filter, setFilter, page, query, setQuery, category, view, withPasswords, shown, running, avatars, link,
    toggle: (p) => isBusy(running.get(p.id)) ? undefined : void act(isOpen(running.get(p.id)) ? desktop.closeProfile(p.id) : openProfile(p)),
    workspace: data.workspaces.find((w) => w.id === look.workspace) ?? data.workspaces[0]!,
    setPage: (p) => {
      setPage(p);
      setQuery("");
    },
    async remove(kind: ItemKind, id, _name, ask) {
      if (!(await ui.confirm({ ...ask, yes: t("delete") }))) return false;
      return (await act(api.remove(kind, id).then(() => true))) === true;
    },
    renew: async () => {
      renewAvatars();
      await act(refresh("all"));
    },
    place(id, to) {
      if (!shown || id === to) return;
      const ids = shown.map((p) => p.id).filter((x) => x !== id);
      ids.splice(ids.indexOf(to), 0, id);
      reorder(ids);
    },
    step(id, by) {
      if (shown) reorder(swap(shown.map((p) => p.id), id, by));
    },
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!app) return;
    const top = stack.at(-1);
    if (e.key === "Escape") {
      if (menu) return closeMenu();
      if (top) return top.close();
      if (query) setQuery("");
    } else if (e.code === "Slash" && !e.shiftKey && !e.ctrlKey && !e.altKey && !top && !menu && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as Element).tagName)) {
      e.preventDefault();
      document.querySelector<HTMLInputElement>("#search")?.focus();
    }
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  const closeMenu = () => {
    setMenu(null);
    if (menu?.back instanceof HTMLElement) menu.back.focus();
  };
  const closing = useRef<Promise<void> | null>(null);
  const closeWindow = () => {
    closing.current ??= (async () => {
      const losing = stack.some((e) => e.guard.current?.dirty);
      if (losing) {
        bm.window.stay();
        if (!(await ui.confirm({ title: t("leave.ask"), text: t("leave.text"), yes: t("leave.yes") }))) return;
      }
      if (!(await saveAll())) {
        bm.window.stay();
        if (!(await ui.confirm({ title: t("unsaved.ask"), text: t("leave.text"), yes: t("unsaved.yes") }))) return;
      }
      bm.window.close();
    })().finally(() => (closing.current = null));
  };
  const onClosing = useRef(closeWindow);
  onClosing.current = closeWindow;
  useEffect(() => bm.window.onClosing(() => onClosing.current()), [bm]);
  useEffect(() => bm.onSave(() => void saveAll()), [bm]);

  const titlebar = bm.hosted ? null : (
    <div className="titlebar-strip">
      <img className="window-icon" src="./icon.png" alt="" /><span className="window-title">Browser Manager</span>
      <div className="window-controls">
        <>
          <button aria-label={t("win.min")} onClick={bm.window.minimize}><Minus size={15} /></button>
          <button aria-label={t("win.max")} onClick={bm.window.maximize}><Square size={12} /></button>
          <button aria-label={t("close")} onClick={closeWindow}><X size={16} /></button>
        </>
      </div>
    </div>
  );
  const covered = stack.length > 0;

  if (failed && !app) {
    return <div className="app no-side">{titlebar}<div className="card-wrap"><main className="card"><UpdateBar desktop={desktop} auto={look?.updates ?? false} act={act} /><div className="empty">{t("err.load")}<br /><button className="btn" onClick={retry}>{t("err.again")}</button></div></main></div></div>;
  }
  if (!app) return <div className="app no-side">{titlebar}</div>;
  return (
    <AppProvider value={app}>
      <div className={`app${bm.hosted ? " hosted" : ""}`}>
        {titlebar}
        <aside className="sidebar" inert={covered}><Sidebar /></aside>
        <div className="card-wrap" inert={covered}>
          <main className="card"><UpdateBar desktop={desktop} auto={app.look.updates} skip={app.look.skip} onSkip={(skip) => setLook({ skip })} often={!!bm.hosted} act={act} /><div className="card-flex">{page === "notes" ? <NotesPage key={app.workspace.id} /> : <List />}</div></main>
        </div>
      </div>
      {stack.map((entry, i) => (
        <FrameContext.Provider key={entry.id} value={entry}>
          <div inert={i < stack.length - 1} style={{ "--layer": i } as CSSProperties}>{entry.dialog(() => { entry.guard.current = null; entry.close(); })}</div>
        </FrameContext.Provider>
      ))}
      {menu && <Menu menu={menu} onClose={closeMenu} onPick={(item) => { closeMenu(); item.run(); }} />}
      <div id="toast" role="status" className={toast ? "on" : ""}>
        {toast && <span>{toast.text}</span>}
      </div>
    </AppProvider>
  );
}

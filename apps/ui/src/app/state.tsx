import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Api, Category, CategoryView, ChangeScope, Desktop, Folder, LinkState, Profile, RunningProfile, Settings, ItemKind, Workspace } from "@browser-manager/core";
import { LANGS, systemLang, t, type Key, type Lang } from "../i18n/i18n.ts";
import { DEFAULT_THEME_ID } from "../themes/themes.ts";

export interface Bridge {
  api: Api;
  desktop: Desktop;
  window: { minimize(): void; maximize(): void; stay(): void; close(): void; onClosing(cb: () => void): () => void };
  onSave(cb: () => void): () => void;
  platform: "desktop";
  /** The page lives inside another program, which has its own window frame and settings. */
  hosted?: {
    /** The workspace whose profiles open on this computer. */
    home(): Promise<number>;
    makeHome(workspaceId: number): Promise<void>;
    /** null: nothing to choose here. */
    chooseFolder: (() => Promise<void>) | null;
    /** The window frame around the page follows its mode. */
    frame(mode: "light" | "dark"): void;
  };
}

export interface Look {
  lang: Lang;
  mode: "system" | "light" | "dark";
  theme: string;
  /** The cross hides the window to the clock. */
  tray: boolean;
  workspace: number;
  /** Categories without a folder are unfolded. */
  loose: boolean;
  /** Ask the site about new versions once a day. */
  updates: boolean;
  /** The person closed the notice about this version. */
  skip: string;
}

/** "all" or a category "c:<id>" */
export type Filter = "all" | `c:${string}`;

export interface Data {
  workspaces: Workspace[];
  profiles: Profile[];
  folders: Folder[];
  categories: Category[];
}

export type MenuItem = { text: string; icon: ReactNode; run: () => void; danger?: boolean };
export type Dialog = (close: () => void) => ReactNode;

export interface Ui {
  open(dialog: Dialog): void;
  confirm(ask: { title: string; text: string; yes: string; no?: string }): Promise<boolean>;
  menu(at: { x: number; y: number }, items: MenuItem[]): void;
  toast(text: string): void;
}

export interface AppState {
  bm: Bridge;
  api: Api;
  ui: Ui;
  look: Look;
  /** The mode that is on now, also when it follows Windows. */
  light: boolean;
  setLook(patch: Partial<Look>): void;
  data: Data;
  workspace: Workspace;
  filter: Filter;
  setFilter(f: Filter): void;
  page: "list" | "notes";
  setPage(p: "list" | "notes"): void;
  query: string;
  setQuery(q: string): void;
  /** The open category, if a category is open. */
  category: Category | null;
  /** What profiles look like in the open category; null while it is being read. */
  view: Map<number, CategoryView> | null;
  /** Profiles that have passwords in the open category. */
  withPasswords: Set<number>;
  /** Profiles of the open filter in their order, before the search. */
  shown: Profile[] | null;
  /** What Chrome does with each profile; a closed one is absent. */
  running: Map<number, RunningProfile["state"]>;
  link: LinkState | null;
  avatars: Record<number, string>;
  /** Opens a closed profile and closes an open one. */
  toggle(p: Profile): void;
  /** Runs a change and shows an error if it failed. */
  act<T>(work: Promise<T>): Promise<T | undefined>;
  /** Asks and deletes for good. */
  remove(kind: ItemKind, id: number | string, name: string, ask: { title: string; text: string }): Promise<boolean>;
  /** Reads everything again, pictures too. */
  renew(): Promise<void>;
  /** Puts a profile next to another one in the order of what is open now. */
  place(id: number, to: number): void;
  /** Changes places with the neighbour above (-1) or below (1). */
  step(id: number, by: 1 | -1): void;
}

const Context = createContext<AppState | null>(null);
export const AppProvider = Context.Provider;
export function useApp(): AppState {
  const app = useContext(Context);
  if (!app) throw new Error("used outside of the app");
  return app;
}

export const errorCode = (e: unknown): string => (e as { code?: string } | null)?.code ?? "failed";
export function errorText(e: unknown): string {
  const code = errorCode(e);
  const known: Key[] = [
    "err.not-found", "err.invalid", "err.secrets-locked", "err.chrome-missing", "err.chrome-failed", "err.chrome-asks",
    "err.profile-open", "err.folder-missing", "err.move-failed", "err.no-space", "err.moving", "err.port-busy", "err.folder-bad",
    "err.damaged", "err.other-home", "err.offline", "err.update-bad",
    "err.code-wrong", "err.code-over", "err.other-offline", "err.files-away", "err.server", "err.no-access",
  ];
  return t(known.find((k) => k === `err.${code}`) ?? "err.failed");
}

function readLook(saved: Settings): Look {
  const base: Look = { lang: systemLang(), mode: "system", theme: DEFAULT_THEME_ID, tray: true, workspace: 0, loose: false, updates: true, skip: "" };
  for (const key of Object.keys(base) as (keyof Look)[]) {
    if (typeof saved[key] === typeof base[key]) Object.assign(base, { [key]: saved[key] });
  }
  if (!LANGS.includes(base.lang)) base.lang = "en";
  return base;
}

const NOBODY: Set<number> = new Set();

/** Everything the program remembers, kept fresh by change events. */
export function useStoredData(api: Api, filter: Filter) {
  const [look, setLookState] = useState<Look | null>(null);
  const [parts, setParts] = useState<Partial<Data>>({});
  const [view, setView] = useState<{ of: string; map: Map<number, CategoryView> } | null>(null);
  const [failed, setFailed] = useState(false);
  const turn = useRef<Record<string, number>>({});
  const wanted = look?.workspace;
  const categoryId = filter.startsWith("c:") ? filter.slice(2) : null;

  // An answer that was overtaken by a newer question is dropped.
  const latest = useCallback(async <T,>(name: string, ask: Promise<T>, use: (value: T) => void) => {
    const mine = (turn.current[name] = (turn.current[name] ?? 0) + 1);
    const value = await ask;
    if (turn.current[name] === mine) use(value);
  }, []);

  const loadProfiles = useCallback(async () => {
    const workspaces = await api.workspaces();
    const of = (workspaces.find((w) => w.id === wanted) ?? workspaces[0]!).id;
    return { workspaces, profiles: await api.profiles(of) };
  }, [api, wanted]);
  const loadTree = useCallback(async () => {
    const [folders, categories] = await Promise.all([api.folders(), api.categories()]);
    return { folders, categories };
  }, [api]);
  const [marked, setMarked] = useState<{ of: string; ids: Set<number> } | null>(null);

  const refresh = useCallback(async (scope: ChangeScope | "all") => {
    const all = scope === "all";
    const merge = (part: Partial<Data>) => setParts((d) => ({ ...d, ...part }));
    await Promise.all([
      (all || scope === "profiles") && latest("profiles", loadProfiles(), merge),
      (all || scope === "categories") && latest("tree", loadTree(), merge),
      (all || scope === "creds") && categoryId && latest("passwords", api.credSummary(categoryId), (list) => setMarked({ of: categoryId, ids: new Set(list.map((c) => c.profileId)) })),
      (all || scope === "profiles") && categoryId && latest("view", api.categoryView(categoryId).catch(() => []), (list) => setView({ of: categoryId, map: new Map(list.map((v) => [v.profileId, v])) })),
    ]);
  }, [api, categoryId, latest, loadProfiles, loadTree]);

  const [attempt, setAttempt] = useState(0);
  const start = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
    api.settings().then((saved) => setLookState(readLook(saved))).catch(() => setFailed(true));
  }, [api]);
  useEffect(start, [start]);

  const ready = look !== null;
  useEffect(() => {
    if (!ready) return;
void refresh("all").catch(() => setFailed(true));
  }, [ready, wanted, attempt]); // eslint-disable-line -- also when another workspace is chosen
  useEffect(() => {
    if (categoryId) void Promise.all([refresh("profiles"), refresh("creds")]).catch(() => setFailed(true));
  }, [categoryId]); // eslint-disable-line -- the rest is covered by change events
  useEffect(() => api.onChange((scope) => {
    if (scope !== "settings" && scope !== "notes") void refresh(scope).catch(() => setFailed(true));
  }), [api, refresh]);

  const setLook = useCallback((patch: Partial<Look>) => {
    setLookState((l) => l && { ...l, ...patch });
    return api.updateSettings(patch as Settings);
  }, [api]);

  const data = parts.workspaces && parts.folders ? (parts as Data) : null;
  return { look, setLook, data, failed, retry: start, refresh, view: view && view.of === categoryId ? view.map : null, withPasswords: marked && marked.of === categoryId ? marked.ids : NOBODY, categoryId };
}

export const isOpen = (state: RunningProfile["state"] | undefined) => state !== undefined && state !== "app";

export const isBusy = (state: RunningProfile["state"] | undefined) => state === "opening" || state === "closing";

/** null: not known yet. */
export function useLink(desktop: Desktop): LinkState | null {
  const [link, setLink] = useState<LinkState | null>(null);
  useEffect(() => {
    let fresh = false;
    const stop = desktop.onLink((s) => { fresh = true; setLink(s); });
    desktop.link().then((s) => !fresh && setLink(s), () => {});
    return stop;
  }, [desktop]);
  return link;
}

export function useRunning(desktop: Desktop) {
  const [running, setRunning] = useState<AppState["running"]>(new Map());
  const [avatars, setAvatars] = useState<Record<number, string>>({});
  useEffect(() => {
    let fresh = false;
    const use = (list: RunningProfile[]) => setRunning(new Map(list.map((r) => [r.id, r.state])));
    const stop = desktop.onRunning((list) => {
      fresh = true;
      use(list);
    });
    desktop.running().then((list) => !fresh && use(list), () => {});
    return stop;
  }, [desktop]);
  const [again, setAgain] = useState(0);
  // Chrome saves the picture while it works, so it is read again when something closes.
  const open = running.size;
  useEffect(() => {
    let gone = false;
    desktop.avatars().then((a) => !gone && setAvatars(a), () => {});
    return () => void (gone = true);
  }, [desktop, open, again]);
  return { running, avatars, renewAvatars: () => setAgain((n) => n + 1) };
}

export function useShown(data: Data | null, filter: Filter, view: Map<number, CategoryView> | null): Profile[] | null {
  return useMemo(() => {
    if (!data) return null;
    if (filter === "all") return data.profiles;
    if (!view) return null;
    const at = new Map([...view.keys()].map((p, i) => [p, i]));
    return data.profiles.filter((p) => at.has(p.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  }, [data, filter, view]);
}

/** Texts being typed right now. They are written before the window closes; false means that it failed. */
export const unsaved = new Set<() => Promise<boolean>>();
export const saveAll = async () => (await Promise.all([...unsaved].map((save) => save()))).every(Boolean);

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, safeStorage, screen, session, shell, type WebFrameMain } from "electron";
import { AppError, copyStore, createLocalApi, createShare, openStore, type Api, type Store } from "@browser-manager/core";
import { createAgents } from "./agents/agents.ts";
import { openDoor } from "./chrome/door.ts";
import { createExtras } from "./chrome/extensions.ts";
import { writeSecret } from "./chrome/clipboard.ts";
import { findChrome } from "./chrome/find.ts";
import { createLauncher } from "./chrome/launcher.ts";
import { chromeProcesses, chromeWindows, closeWindows } from "./chrome/win32.ts";
import { createDesktop, guardRemoval } from "./desktop.ts";
import { createCallHandler } from "./ipc.ts";
import { createAutostart } from "./login.ts";
import { openPlace } from "./place.ts";
import { ORIGIN, serveUi } from "./protocol.ts";
import { createSecretCopy } from "./secretCopy.ts";
import { startTexts } from "./startTexts.ts";
import { createTray } from "./tray.ts";
import { dpapi } from "./chrome/dpapi.ts";
import { createLink } from "./link/link.ts";
import { createUpdates } from "./update.ts";
import { openVault, type Vault } from "./vault.ts";
import { createReviver, LEAST, readFrame, saveFrame, steady } from "./window.ts";
import updateConfig from "../update.json" with { type: "json" };

const here = import.meta.dirname;
const dataDir = process.env.BM_DATA_DIR ? resolve(process.env.BM_DATA_DIR) : join(app.getPath("appData"), app.isPackaged ? "Browser Manager" : "Browser Manager Dev");
mkdirSync(dataDir, { recursive: true });
app.setPath("userData", dataDir); // also makes the single-instance lock belong to this data folder
app.setAppUserModelId("dev.browsermanager.app");

let win: BrowserWindow | null = null;
let store: Store | null = null;
let saved = false; // the page has written everything, the window may close
let quitting = false; // "Exit" was chosen, not just the cross
let tray: ReturnType<typeof createTray> | null = null;
let toTray = true;
let hurry: NodeJS.Timeout | undefined;
const SAVE_LIMIT = 3000; // for a page that does not answer

const isOurs = (e: { senderFrame: WebFrameMain | null }) =>
  win !== null && e.senderFrame === win.webContents.mainFrame && e.senderFrame.origin === ORIGIN;

function closeOffTheNetwork(): void {
  const s = session.defaultSession;
  s.setSpellCheckerEnabled(false); // it would download dictionaries
  s.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(app|devtools|data|blob):/.test(d.url) }));
  s.setPermissionRequestHandler((_, permission, done) => done(permission === "clipboard-sanitized-write"));
  s.setPermissionCheckHandler((_, permission) => permission === "clipboard-sanitized-write");
}

/** Closes the program itself, after the page has written everything. */
function leave(): void {
  quitting = true;
  win?.close();
}

let onHidden = async (): Promise<void> => {};
let beforeEnd = async (): Promise<void> => {}; // the exchange with other computers uses the data, so it ends first

function showWindow(): void {
  if (win?.isMinimized()) win.restore();
  if (!process.env.BM_HIDDEN) win?.show();
  win?.focus();
}

function finish(): void {
  clearTimeout(hurry);
  if (tray && toTray && !quitting) {
    win?.hide();
    void onHidden();
    return;
  }
  saved = true;
  win?.close();
}

function openWindow(): void {
  const { maximized, ...frame } = readFrame(dataDir, screen.getAllDisplays().map((d) => d.workArea));
  win = new BrowserWindow({
    ...frame, minWidth: LEAST.width, minHeight: LEAST.height, show: false, frame: false, backgroundColor: "#ffffff",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  const given = win.getNormalBounds();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  const load = () => void win?.loadURL(`${ORIGIN}/index.html`);
  const broke = createReviver({
    reload: load,
    tell() {
      if (!process.env.BM_HIDDEN) dialog.showErrorBox("Browser Manager", startTexts(app.getLocale()).page);
      load();
    },
  });
  win.webContents.on("render-process-gone", (_, { reason }) => {
    console.error("the page is gone:", reason);
    if (!quitting) broke(reason);
  });
  if (maximized && !process.env.BM_HIDDEN) win.once("show", () => win?.maximize()); // before that it would show itself
  if (!process.env.BM_HIDDEN && !process.argv.includes("--hidden")) win.once("ready-to-show", () => win?.show());
  saved = false;
  win.on("close", (e) => {
    saveFrame(dataDir, steady(frame, given, win!.getNormalBounds()), win!.isMaximized());
    if (saved) return;
    e.preventDefault(); // Alt F4 and the taskbar: let the page write the text being typed, it answers with "close", or "stay" to ask the person first
    win?.webContents.send("bm:closing");
    clearTimeout(hurry);
    hurry = setTimeout(finish, SAVE_LIMIT);
  });
  win.on("query-session-end", () => win?.webContents.send("bm:save")); // Windows may be shutting down, but can still change its mind
  win.on("session-end", () => (quitting = true));
  win.on("closed", () => (win = null));
  load();
}

function start(): void {
  store = openStore(join(dataDir, "data.db"));
  const place = openPlace(dataDir);
  void place.tidy().then(() => place.forget([])).catch((e: Error) => console.error("old folders:", e.message));
  let vault: Vault | null = null;
  try {
    vault = openVault(dataDir, safeStorage);
  } catch (e) {
    console.error("passwords do not open:", (e as Error).message); // notes and profiles work without them
  }
  const key = () => vault?.key ?? null;
  const local = createLocalApi(store, key);
  const extras = createExtras({
    dir: dataDir, agentSource: join(here, "extension"),
    blockerSource: join(here, "../adblock"),
  });
  const chrome = createLauncher({
    processes: chromeProcesses, windows: chromeWindows, closeWindows, findChrome,
    start(exe, args, extensions) {
      const door = extensions.length ? openDoor() : null;
      // Its own working folder: a portable copy of this program is unpacked into a folder that must be free to disappear.
      const child = spawn(exe, door ? [...args, "--remote-debugging-pipe"] : args, { cwd: dirname(exe), detached: true, stdio: door?.stdio ?? "ignore" });
      child.on("error", (e) => console.error("Chrome did not start:", e.message));
      child.unref();
      door?.started();
      door?.load(extensions).catch((e: Error) => console.error("extensions:", e.message));
    },
  }, {
    dir: place.dir, path: place.path,
    async prepare(id) {
      const { email, kind } = await local.profile(id);
      if (kind === "data") throw new AppError("invalid", "this profile has no Chrome");
      const { on, extension, port } = agents.state();
      const blocker = (await local.settings()).adblock === true ? extras.blocker() : null;
      const folders = [...(on && extension && port ? [extras.agent(id, port, agents.token(id))] : []), ...(blocker ? [blocker] : [])];
      link.starting(id);
      return { name: email, args: process.env.BM_CHROME_ARGS?.split("|") ?? [], extensions: folders };
    },
  });
  const api: Api = {
    ...local,
    async saveCred(c) {
      await vault?.ready;
      return local.saveCred(c);
    },
    remove: guardRemoval(local, chrome),
  };
  api.onChange((scope) => win?.webContents.send("bm:change", scope));
  chrome.onChange((list) => {
    win?.webContents.send("bm:running", list);
    agents.running(list.map((r) => r.id));
  });
  app.on("will-quit", chrome.stop);
  const agents = createAgents({
    api, dir: dataDir, safe: safeStorage,
    desktop: { openProfile: (id) => desktop.openProfile(id), closeProfile: chrome.close, running: async () => chrome.running() },
  });
  void agents.start().catch((e: Error) => console.error("agents:", e.message));
  const link = createLink({
    dir: dataDir, name: hostname(), key, ready: async () => vault?.ready, share: createShare(store, key, () => link.id()), dpapi,
    place: place.dir, used: () => (place.isMoving() ? () => true : chrome.used()), hold: chrome.hold, awaited: chrome.awaited, gone: (ids) => void place.forget(ids).catch((e: Error) => console.error("old folders:", e.message)),
    changed: () => win?.webContents.send("bm:change", "all"),
    ...(process.env.BM_LINK_PORT ? { port: Number(process.env.BM_LINK_PORT) } : {}),
  });
  link.onChange((state) => win?.webContents.send("bm:link", state));
  let used = new Set<number>();
  chrome.onChange((list) => {
    const now = new Set(list.map((r) => r.id));
    for (const id of used) if (!now.has(id)) link.closed(id);
    for (const id of now) if (!used.has(id)) link.opened(id);
    used = now;
  });
  void link.start();
  const updates = createUpdates({
    dir: dataDir, version: app.getVersion(), config: updateConfig,
    installed: app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE,
    run(installer) {
      const child = spawn(installer, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" });
      child.on("error", (e) => dialog.showErrorBox("Browser Manager", e.message)); // for example stopped by an antivirus
      child.on("spawn", leave);
      child.unref();
    },
  });
  const copySecret = createSecretCopy({
    read: () => clipboard.readText(), clear: () => clipboard.clear(),
    write(text) {
      try { writeSecret(text); } catch (e) { console.error("clipboard:", (e as Error).message); return clipboard.writeText(text); }
    },
  });
  beforeEnd = async () => void (await Promise.allSettled([link.stop(), copySecret.end()]));
  const desktop = createDesktop({
    chrome, place, agents, updates, link, copySecret,
    openPage: (url) => void shell.openExternal(url),
    adblock: {
      get: async () => (extras.hasBlocker() ? (await local.settings()).adblock === true : null),
      set: (on) => api.updateSettings({ adblock: on === true }),
    },
    autostart: createAutostart(app, process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath, app.isPackaged && !process.env.BM_DATA_DIR),
    profileIds: async () => (await Promise.all((await local.workspaces()).map((w) => local.profiles(w.id)))).flat().map((p) => p.id),
    copyData: (to) => copyStore(store!, to),
    trash: (path) => shell.trashItem(path),
    async askFile() {
      if (process.env.BM_SAVE) return process.env.BM_SAVE;
      const day = new Date().toLocaleDateString("sv"); // 2026-12-26
      const { filePath } = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath("documents"), `Browser Manager ${day}.db`), filters: [{ name: "Browser Manager", extensions: ["db"] }] });
      return filePath || null;
    },
    async askFolder() {
      if (process.env.BM_PICK) return process.env.BM_PICK; // a dialog of Windows cannot be answered by a test
      const { filePaths } = await dialog.showOpenDialog(win!, { properties: ["openDirectory", "createDirectory"] });
      return filePaths[0] ?? null;
    },
  });
  chrome.watch(2000); // tells at once about profiles that are open already, so everybody who listens must exist
  ipcMain.handle("bm:call", createCallHandler({ ...api, ...desktop }, isOurs));
  ipcMain.on("bm:window", (e, action: unknown) => {
    if (!win || !isOurs(e)) return;
    if (action === "minimize") win.minimize();
    else if (action === "maximize") win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === "stay") {
      clearTimeout(hurry);
      quitting = false;
      showWindow();
    }
    else if (action === "close") finish();
  });
  const serve = serveUi(join(here, "ui"));
  protocol.handle("app", (request) => serve(request.url));
  closeOffTheNetwork();
  Menu.setApplicationMenu(null);
  openWindow();
  if (!process.env.BM_HIDDEN || process.env.BM_TRAY) startTray(local);
}

function startTray(api: Api): void {
  tray = createTray({
    open: showWindow,
    exit: leave,
  });
  const read = async () => {
    const s = await api.settings();
    toTray = s.tray !== false;
    tray?.setLang(s.lang);
    return s;
  };
  void read();
  api.onChange((scope) => scope === "settings" && void read());
  onHidden = async () => {
    if ((await read()).trayTold) return;
    tray?.explain();
    await api.updateSettings({ trayTold: true });
  };
}

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showWindow);
  app.on("window-all-closed", () => app.quit());
  let ended = false;
  app.on("will-quit", (e) => {
    if (ended) return;
    e.preventDefault();
    ended = true;
    tray?.destroy();
    void beforeEnd().catch((x: Error) => console.error("link:", x.message)).finally(() => {
      store?.close();
      app.quit();
    });
  });
  void app.whenReady().then(() => {
    try {
      start();
    } catch (e) {
      const newer = (e as { code?: string }).code === "newer-data";
      console.error(e);
      if (!process.env.BM_HIDDEN) dialog.showErrorBox("Browser Manager", newer
        ? startTexts(app.getLocale()).newer
        : `${startTexts(app.getLocale()).folder}\n\n${dataDir}\n${(e as Error).message}`);
      app.exit(1);
    }
  });
}

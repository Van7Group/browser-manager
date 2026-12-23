import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, powerMonitor, safeStorage, session, shell, type WebFrameMain } from "electron";
import { AppError, createLocalApi, createShare, openStore, type Api, type Store } from "@browser-manager/core";
import { createAgents } from "./agents/agents.ts";
import { createExtras, loadExtensions } from "./chrome/extensions.ts";
import { findChrome } from "./chrome/find.ts";
import { createLauncher } from "./chrome/launcher.ts";
import { chromeProcesses, chromeWindows, closeWindows } from "./chrome/win32.ts";
import { createDesktop, guardRemoval } from "./desktop.ts";
import { createCallHandler } from "./ipc.ts";
import { createAutostart } from "./login.ts";
import { openPlace } from "./place.ts";
import { ORIGIN, serveUi } from "./protocol.ts";
import { createTray } from "./tray.ts";
import { dpapi } from "./chrome/dpapi.ts";
import { createLink } from "./link/link.ts";
import { createUpdates } from "./update.ts";
import { openVault, type Vault } from "./vault.ts";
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
  win = new BrowserWindow({
    width: 1100, height: 750, minWidth: 720, minHeight: 520, show: false, frame: false, backgroundColor: "#ffffff",
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  if (!process.env.BM_HIDDEN && !process.argv.includes("--hidden")) win.once("ready-to-show", () => win?.show());
  saved = false;
  win.on("close", (e) => {
    if (saved) return;
    e.preventDefault(); // Alt F4 and the taskbar: let the page write the text being typed, it answers with "close", or "stay" to ask the person first
    win?.webContents.send("bm:closing");
    clearTimeout(hurry);
    hurry = setTimeout(finish, SAVE_LIMIT);
  });
  win.on("query-session-end", () => win?.webContents.send("bm:save")); // Windows may be shutting down, but can still change its mind
  win.on("session-end", () => (quitting = true));
  win.on("closed", () => (win = null));
  void win.loadURL(`${ORIGIN}/index.html`);
}

function start(): void {
  store = openStore(join(dataDir, "data.db"));
  const place = openPlace(dataDir);
  void place.tidy();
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
  const wanted = new Map<number, string[]>(); // extensions for the profile that is being started
  const chrome = createLauncher({
    processes: chromeProcesses, windows: chromeWindows, closeWindows, findChrome,
    start(exe, args) {
      // Its own working folder: a portable copy of this program is unpacked into a folder that must be free to disappear.
      const child = spawn(exe, args, { cwd: dirname(exe), detached: true, stdio: "ignore" });
      child.on("error", (e) => console.error("Chrome did not start:", e.message));
      child.unref();
    },
  }, {
    dir: place.dir, path: place.path,
    async prepare(id) {
      const { email, kind } = await local.profile(id);
      if (kind === "data") throw new AppError("invalid", "this profile has no Chrome");
      const { on, extension, port } = agents.state();
      const blocker = (await local.settings()).adblock === true ? extras.blocker() : null;
      const folders = [...(on && extension && port ? [extras.agent(id, port, agents.token(id))] : []), ...(blocker ? [blocker] : [])];
      wanted.set(id, folders);
      link.starting(id);
      // Only an extension needs this door into Chrome, so without one it stays closed.
      return { name: email, args: [...(folders.length ? ["--remote-debugging-port=0"] : []), ...(process.env.BM_CHROME_ARGS?.split("|") ?? [])] };
    },
    started(id, dir) {
      const folders = wanted.get(id) ?? [];
      if (folders.length) loadExtensions(dir, folders).catch((e: Error) => console.error("extensions:", e.message));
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
    dir: dataDir, name: hostname(), key, share: createShare(store, key, () => link.id()), dpapi,
    place: place.dir, used: () => (place.isMoving() ? () => true : chrome.used()), hold: chrome.hold, gone: place.forget,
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
  app.on("will-quit", () => void link.stop());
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
  const desktop = createDesktop({
    chrome, place, agents, updates, link,
    openPage: (url) => void shell.openExternal(url),
    adblock: {
      get: async () => (extras.hasBlocker() ? (await local.settings()).adblock === true : null),
      set: (on) => api.updateSettings({ adblock: on === true }),
    },
    autostart: createAutostart(app, process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath, app.isPackaged && !process.env.BM_DATA_DIR),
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
  app.on("will-quit", () => {
    tray?.destroy();
    store?.close();
  });
  void app.whenReady().then(() => {
    try {
      start();
    } catch (e) {
      const newer = (e as { code?: string }).code === "newer-data";
      console.error(e);
      if (!process.env.BM_HIDDEN) dialog.showErrorBox("Browser Manager", newer
        ? "This data was saved by a newer version. Please update the program. Nothing was changed."
        : `Could not open the data folder. Nothing was changed.\n\n${dataDir}\n${(e as Error).message}`);
      app.exit(1);
    }
  });
}

import { contextBridge, ipcRenderer } from "electron";
import type { Api, ChangeScope, Desktop, LinkState, RunningProfile } from "@browser-manager/core";
import type { CallResult } from "./ipc.ts";

const METHODS = [
  "workspaces", "createWorkspace", "renameWorkspace", "reorderWorkspaces",
  "profiles", "profile", "createProfile", "updateProfile", "reorderProfiles", "assign", "setInCategory",
  "folders", "createFolder", "updateFolder", "reorderFolders",
  "categories", "createCategory", "updateCategory", "reorderCategories",
  "categoryView", "setCategoryNote", "setCategoryColor", "reorderInCategory",
  "creds", "saveCred", "credSummary", "notes", "createNote", "updateNote",
  "remove", "settings", "updateSettings",
] as const satisfies (keyof Api)[];

const DESKTOP = [
  "openProfile", "closeProfile", "running", "avatars", "place", "movePlace", "saveCopy", "oldFolders", "trashFolder", "autostart", "setAutostart",
  "agents", "setAgents", "agentKey", "newAgentKey", "agentSetup", "adblock", "setAdblock",
  "updates", "checkUpdate", "installUpdate", "copySecret",
  "link", "linkCode", "linkCancel", "linkAllow", "linkJoin", "linkForget", "linkAddress", "takeWorkspace",
] as const satisfies (keyof Desktop)[];

// Fails to compile when a method is missing from the lists above.
const complete: Exclude<keyof Api | keyof Desktop, (typeof METHODS)[number] | (typeof DESKTOP)[number] | "onChange" | "onRunning" | "onLink"> extends never ? true : never = true;
void complete;

const call = (method: string) => async (...args: unknown[]) => {
  const result: CallResult = await ipcRenderer.invoke("bm:call", method, args);
  if (result.ok) return result.value;
  throw { code: result.code, message: result.message }; // the bridge drops extra fields of Error objects
};

const calls = (names: readonly string[]) => Object.fromEntries(names.map((m) => [m, call(m)]));
const event = <T>(name: string) => (cb: (value: T) => void) => {
  const listen = (_: unknown, value: T) => cb(value);
  ipcRenderer.on(name, listen);
  return () => void ipcRenderer.off(name, listen);
};

const api = { ...calls(METHODS), onChange: event<ChangeScope>("bm:change") } as Api;
const desktop = { ...calls(DESKTOP), onRunning: event<RunningProfile[]>("bm:running"), onLink: event<LinkState>("bm:link") } as Desktop;

const act = (action: "minimize" | "maximize" | "stay" | "close") => () => ipcRenderer.send("bm:window", action);

const bm = {
  api,
  desktop,
  window: {
    minimize: act("minimize"), maximize: act("maximize"), stay: act("stay"), close: act("close"),
    /** The window is about to close. Answer with close() when everything is written, or with stay(). */
    onClosing(cb: () => void) {
      const listen = () => cb();
      ipcRenderer.on("bm:closing", listen);
      return () => void ipcRenderer.off("bm:closing", listen);
    },
  },
  /** Write now what is being typed: Windows is about to end the session. */
  onSave: event<void>("bm:save"),
  platform: "desktop" as const,
};
export type Bridge = typeof bm;

contextBridge.exposeInMainWorld("bm", bm);

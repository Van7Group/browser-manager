import { join } from "node:path";
import { AppError, type Api, type Desktop } from "@browser-manager/core";
import type { Agents } from "./agents/agents.ts";
import type { Link } from "./link/link.ts";
import type { Updates } from "./update.ts";
import { readAvatars } from "./avatars.ts";
import type { Launcher } from "./chrome/launcher.ts";
import type { createAutostart } from "./login.ts";
import type { PlaceKeeper } from "./place.ts";

interface Parts {
  chrome: Launcher;
  place: PlaceKeeper;
  autostart: ReturnType<typeof createAutostart>;
  agents: Agents;
  adblock: { get(): Promise<boolean | null>; set(on: boolean): Promise<void> };
  askFolder(): Promise<string | null>;
  updates: Updates;
  openPage(url: string): void;
  link: Link;
  copySecret(text: string): Promise<void>;
  /** Every profile in the data, also of other computers. */
  profileIds(): Promise<number[]>;
  askFile(): Promise<string | null>;
  copyData(to: string): void;
  trash(path: string): Promise<void>;
}

export function createDesktop({ chrome, place, autostart, agents, adblock, askFolder, updates, openPage, link, copySecret, profileIds, askFile, copyData, trash }: Parts): Desktop {
  function calm(): void {
    if (place.isMoving()) throw new AppError("moving", "the profiles are moving");
  }
  let known: string | null = null; // the folder chosen last, for the question about former profiles
  return {
    async openProfile(id, anew) {
      if (place.isMoving()) throw new AppError("moving", "profiles are being moved");
      await link.beforeOpen(id, anew === true);
      await chrome.open(id);
    },
    closeProfile: (id) => chrome.close(id),
    running: async () => chrome.running(),
    avatars: () => readAvatars(place.path()),
    place: () => place.info(),
    async movePlace(opts) {
      calm();
      if (chrome.inUse()) throw new AppError("profile-open", "close every profile first");
      const to = opts?.back === true ? known : await askFolder();
      if (!to) return false;
      known = to;
      if (chrome.inUse()) throw new AppError("profile-open", "close every profile first");
      if (opts?.back === true) place.back(to);
      else if (opts?.fresh === true) place.fresh(to);
      else await place.move(to, chrome.inUse);
      return true;
    },
    async saveCopy() {
      const to = await askFile();
      if (!to) return false;
      copyData(to);
      return true;
    },
    async oldFolders() {
      calm();
      return place.strays(await profileIds());
    },
    async trashFolder(id) {
      calm();
      if (!(await place.strays(await profileIds())).some((f) => f.id === id)) throw new AppError("invalid", "this folder belongs to a profile");
      if (chrome.inUse(id)) throw new AppError("profile-open", "Chrome still uses this folder");
      await trash(join(place.dir(), String(id)));
    },
    autostart: async () => autostart.get(),
    setAutostart: async (on) => autostart.set(on),
    agents: async () => agents.state(),
    setAgents: agents.set,
    agentKey: async () => agents.key(),
    newAgentKey: async () => agents.newKey(),
    agentSetup: async () => agents.setup(),
    adblock: adblock.get,
    setAdblock: adblock.set,
    updates: async () => updates.state(),
    checkUpdate: updates.check,
    async installUpdate() {
      if (updates.state().installed) await updates.install();
      else if (updates.page) openPage(updates.page);
    },
    async copySecret(text) {
      if (typeof text !== "string" || text.length > 100_000) throw new AppError("invalid", "text");
      await copySecret(text);
    },
    onRunning: chrome.onChange,
    link: async () => link.state(),
    linkCode: link.showCode,
    linkCancel: link.cancel,
    linkAllow: link.allow,
    linkJoin: (address, code) => link.join(address, code),
    linkForget: link.forget,
    linkAddress: link.readdress,
    async takeWorkspace(id, force) {
      calm();
      await link.takeWorkspace(id, force === true);
    },
    onLink: link.onChange,
  };
}

/** An open profile cannot be deleted: Chrome would go on writing into a folder nobody shows. */
export function guardRemoval(api: Api, chrome: Pick<Launcher, "inUse">): Api["remove"] {
  return async (kind, id) => {
    const ids = kind === "profile" ? [Number(id)] : kind === "workspace" ? (await api.profiles(Number(id))).map((p) => p.id) : [];
    if (ids.some((p) => chrome.inUse(p))) throw new AppError("profile-open", "close the profile first");
    return api.remove(kind, id);
  };
}

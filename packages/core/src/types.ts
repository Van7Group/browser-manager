export type ErrorCode = "not-found" | "note-clear-confirm" | "secrets-locked" | "newer-data" | "invalid"
  | "chrome-missing" | "chrome-failed" | "chrome-asks" | "profile-open" | "folder-missing" | "move-failed" | "no-space" | "port-busy" | "moving"
  | "damaged" | "folder-known" | "folder-bad" | "data-here" | "other-home" | "code-wrong" | "code-over" | "other-offline" | "files-away" | "failed" | "update-bad" | "offline";

export class AppError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string = code) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

export type ProfileKind = "google" | "data";

export interface Workspace {
  id: number;
  name: string;
  /** The computer where this workspace is opened and changed. null: this one. */
  home: string | null;
}

export interface Profile {
  id: number;
  workspaceId: number;
  email: string;
  note: string;
  color: string;
  kind: ProfileKind;
  categoryIds: string[];
  sortOrder: number;
}

export type ProfilePatch = Partial<Pick<Profile, "email" | "note" | "color" | "kind" | "categoryIds">>;

export interface Folder {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
  sortOrder: number;
}

export interface Category {
  id: string;
  folderId: string | null;
  name: string;
  color: string;
  /** PNG as a data URL */
  icon: string | null;
  sortOrder: number;
}

/** What a profile looks like inside one category. */
export interface CategoryView {
  profileId: number;
  note: string;
  color: string;
  sortOrder: number;
}

export interface CredField {
  name: string;
  value: string;
  secret: boolean;
}

export interface CredSet {
  id: number;
  profileId: number;
  categoryId: string | null;
  label: string;
  fields: CredField[];
}

export interface Note {
  id: number;
  workspaceId: number;
  title: string;
  body: string;
  color: string;
  pinned: boolean;
  updatedAt: string;
}

export type ItemKind = "profile" | "category" | "folder" | "note" | "cred" | "workspace";

/** "profiles" covers workspaces and per-category data; "all" means that anything may have changed. */
export type ChangeScope = "profiles" | "categories" | "notes" | "creds" | "all" | "settings";

export type NotePatch = Partial<Pick<Note, "title" | "body" | "color" | "pinned">>;
export type Settings = Record<string, string | number | boolean>;

/** Everything the interface may ask for. It does not know where the data lives. Errors carry an ErrorCode in `code`. */
export interface Api {
  workspaces(): Promise<Workspace[]>;
  createWorkspace(name: string): Promise<Workspace>;
  renameWorkspace(id: number, name: string): Promise<Workspace>;
  reorderWorkspaces(ids: number[]): Promise<void>;

  profiles(workspaceId: number): Promise<Profile[]>;
  profile(id: number): Promise<Profile>;
  createProfile(p: { workspaceId: number; email: string; note?: string; kind?: ProfileKind; categoryIds?: string[] }): Promise<Profile>;
  updateProfile(id: number, patch: ProfilePatch, opts?: { clearNote?: boolean }): Promise<Profile>;
  reorderProfiles(ids: number[]): Promise<void>;
  assign(workspaceId: number, categoryId: string, profileIds: number[]): Promise<void>;
  setInCategory(profileId: number, categoryId: string, on: boolean): Promise<void>;

  folders(): Promise<Folder[]>;
  createFolder(f: { name: string; color?: string }): Promise<Folder>;
  updateFolder(id: string, patch: Partial<Pick<Folder, "name" | "color" | "collapsed">>): Promise<Folder>;
  reorderFolders(ids: string[]): Promise<void>;

  categories(): Promise<Category[]>;
  createCategory(c: { name: string; folderId?: string | null; color?: string; icon?: string | null }): Promise<Category>;
  updateCategory(id: string, patch: Partial<Pick<Category, "name" | "folderId" | "color" | "icon">>): Promise<Category>;
  reorderCategories(ids: string[]): Promise<void>;

  categoryView(categoryId: string): Promise<CategoryView[]>;
  setCategoryNote(profileId: number, categoryId: string, note: string, opts?: { clear?: boolean }): Promise<void>;
  setCategoryColor(profileId: number, categoryId: string, color: string): Promise<void>;
  reorderInCategory(categoryId: string, profileIds: number[]): Promise<void>;

  /** With a category only its sets: far less work when the data is on another computer. */
  creds(profileId: number, categoryId?: string): Promise<CredSet[]>;
  saveCred(c: Omit<CredSet, "id"> & { id?: number }): Promise<number>;
  credSummary(categoryId?: string): Promise<{ profileId: number; categoryId: string | null }[]>;

  notes(workspaceId: number): Promise<Note[]>;
  createNote(n: { workspaceId: number } & NotePatch): Promise<Note>;
  updateNote(id: number, patch: NotePatch): Promise<Note>;

  /** For good. The folder of Chrome stays on the disk. */
  remove(kind: ItemKind, id: number | string): Promise<void>;

  settings(): Promise<Settings>;
  updateSettings(patch: Settings): Promise<void>;

  onChange(cb: (scope: ChangeScope) => void): () => void;
}

/** "app" means that the browser is closed and only an installed web app of this profile still works. */
export interface RunningProfile {
  id: number;
  state: "opening" | "open" | "closing" | "app";
}

/** Where the folders of Chrome profiles live. Sizes are bytes, null while the disk is absent. */
export interface Place {
  dir: string;
  ok: boolean;
  used: number | null;
  free: number | null;
  moving: boolean;
  /** The former folder, when it could not be removed after a move. */
  left: string | null;
}

/** A folder of Chrome that belongs to no profile any more. The name is what Chrome remembers, it may be empty. */
export interface OldFolder { id: number; name: string; used: number }

export interface AgentsState {
  on: boolean;
  /** null: nothing listens. */
  port: number | null;
  error: ErrorCode | null;
  extension: boolean;
  api: boolean;
  /** Profiles that agents keep for themselves. */
  kept: number[];
}
/** `free` lets other agents use every kept profile. */
export type AgentsChange = Partial<Pick<AgentsState, "on" | "extension" | "api">> & { free?: boolean };

export interface UpdateState {
  /** This build knows where its releases are. */
  configured: boolean;
  version: string;
  /** False: a portable copy, it is replaced by hand. */
  installed: boolean;
  latest: { version: string; notes: string } | null;
  /** How much of it is downloaded, in percent. null: nothing is coming now. */
  progress: number | null;
}

export interface LinkDevice { id: string; name: string; online: boolean }
export interface LinkState {
  /** "host": other computers connect here. "guest": this one is connected to another. */
  role: "none" | "host" | "guest";
  name: string;
  /** Where other computers find this one. */
  addresses: string[];
  port: number;
  code: { code: string; until: number } | null;
  /** Somebody typed the right code. Both screens show the words with these numbers (0 to 63). */
  asking: { name: string; words: number[] } | null;
  /** This computer typed a code and waits for the button on the other one. */
  waiting: { name: string; words: number[] } | null;
  devices: LinkDevice[];
  /** Profiles that still have to be sent. An open one goes when it is closed. */
  pending: number;
  /** Profiles whose files could not be sent. */
  failed: number[];
  /** Moved here, but the files are still on the other computer. */
  unfetched: number;
  /** Profiles whose files are coming right now. */
  fetching: number[];
  /** Names of the computers by their ids, for the homes of workspaces. */
  names: Record<string, string>;
  error: ErrorCode | null;
}

/** What depends on this computer rather than on the stored data: Chrome, disks and Windows. */
export interface Desktop {
  /** `anew`: although its files stayed on a computer that is not connected any more. */
  openProfile(id: number, anew?: boolean): Promise<void>;
  closeProfile(id: number): Promise<void>;
  running(): Promise<RunningProfile[]>;
  /** Google pictures of profiles as data URLs. */
  avatars(): Promise<Record<number, string>>;
  place(): Promise<Place>;
  /** Asks for a folder and moves the profiles there. `fresh` starts an empty one when the old is lost. `back` goes to the former profiles found in the folder chosen last. False: nothing was chosen. */
  movePlace(opts?: { fresh?: boolean; back?: boolean }): Promise<boolean>;
  /** Asks where and writes lists, notes and encrypted passwords into one file. False: nothing was chosen. */
  saveCopy(): Promise<boolean>;
  /** Folders of Chrome that stayed after their profiles were deleted. */
  oldFolders(): Promise<OldFolder[]>;
  /** One of them goes to the recycle bin. */
  trashFolder(id: number): Promise<void>;
  /** null: this copy cannot start with Windows. */
  autostart(): Promise<boolean | null>;
  setAutostart(on: boolean): Promise<void>;
  /** Work of AI agents through this computer. */
  agents(): Promise<AgentsState>;
  setAgents(change: AgentsChange): Promise<AgentsState>;
  agentKey(): Promise<string>;
  /** The old key stops working at once. */
  newAgentKey(): Promise<string>;
  /** Text for the settings of an agent. It contains the key. */
  agentSetup(): Promise<string>;
  /** null: this copy was built without the ad blocker. */
  adblock(): Promise<boolean | null>;
  setAdblock(on: boolean): Promise<void>;
  updates(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  /** An installed program updates itself, for a portable one the page of the release opens. */
  installUpdate(): Promise<void>;
  /** Into the clipboard for a minute, past the history of Windows. */
  copySecret(text: string): Promise<void>;
  onRunning(cb: (list: RunningProfile[]) => void): () => void;
  link(): Promise<LinkState>;
  /** Opens this computer for one more by a new code. */
  linkCode(): Promise<LinkState>;
  linkCancel(): Promise<void>;
  /** The answer to "asking". */
  linkAllow(yes: boolean): Promise<void>;
  /** Done when the other computer has agreed. */
  linkJoin(address: string, code: string): Promise<void>;
  linkForget(deviceId: string): Promise<void>;
  /** The first computer has another address now. */
  linkAddress(address: string): Promise<void>;
  /** This computer becomes the home of the workspace. `force`: although its home does not answer. */
  takeWorkspace(id: number, force?: boolean): Promise<void>;
  onLink(cb: (state: LinkState) => void): () => void;
}

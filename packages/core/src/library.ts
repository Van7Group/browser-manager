import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import * as check from "./check.ts";
import { NOTE_MAX, noteChange } from "./noteChange.ts";
import { atomic, type Store } from "./store.ts";
import { AppError, type Category, type Folder, type Profile, type ProfileKind, type ProfilePatch, type Workspace } from "./types.ts";

type Row = Record<string, string | number | null>;

export class Library {
  #db: DatabaseSync;
  constructor(store: Store) {
    this.#db = store.db;
  }

  // Workspaces

  workspaces(): Workspace[] {
    return this.#db.prepare("SELECT id, name, home FROM workspaces ORDER BY sort_order, id").all().map((r) => ({ id: Number(r.id), name: String(r.name), home: r.home as string | null }));
  }

  createWorkspace(name: string): Workspace {
    const clean = check.name(name);
    const { lastInsertRowid } = this.#db.prepare("INSERT INTO workspaces(name, sort_order) SELECT ?, coalesce(max(sort_order), 0) + 1 FROM workspaces").run(clean);
    return { id: Number(lastInsertRowid), name: clean, home: null };
  }

  renameWorkspace(id: number, name: string): Workspace {
    const clean = check.name(name);
    this.#changed(this.#db.prepare("UPDATE workspaces SET name = ? WHERE id = ?").run(clean, id).changes, "workspace");
    return { id, name: clean, home: null };
  }

  reorderWorkspaces(ids: number[]): void {
    this.#reorder("workspaces", this.workspaces().map((w) => w.id), ids);
  }

  // Profiles

  profiles(workspaceId: number): Profile[] {
    const links = new Map<number, string[]>();
    for (const r of this.#db.prepare(`SELECT pc.profile_id, pc.category_id FROM profile_categories pc JOIN categories c ON c.id = pc.category_id
      JOIN profiles p ON p.id = pc.profile_id WHERE p.workspace_id = ? AND pc.assigned = 1 ORDER BY c.sort_order, c.rowid`).all(workspaceId)) {
      const list = links.get(Number(r.profile_id));
      if (list) list.push(String(r.category_id));
      else links.set(Number(r.profile_id), [String(r.category_id)]);
    }
    return (this.#db.prepare("SELECT * FROM profiles WHERE workspace_id = ? ORDER BY sort_order, id").all(workspaceId) as Row[])
      .map((r) => toProfile(r, links.get(Number(r.id)) ?? []));
  }

  profile(id: number): Profile {
    const row = this.#db.prepare("SELECT * FROM profiles WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new AppError("not-found", "profile");
    const links = this.#db.prepare(`SELECT pc.category_id FROM profile_categories pc JOIN categories c ON c.id = pc.category_id
      WHERE pc.profile_id = ? AND pc.assigned = 1 ORDER BY c.sort_order, c.rowid`).all(id);
    return toProfile(row, links.map((l) => String(l.category_id)));
  }

  createProfile(p: { workspaceId: number; email: string; note?: string; kind?: ProfileKind; categoryIds?: string[] }): Profile {
    const email = check.name(p.email, 320, "email");
    const note = check.text(p.note ?? "", NOTE_MAX, "note");
    const kind = checkKind(p.kind ?? "google");
    return atomic(this.#db, () => {
      this.#exists("workspaces", p.workspaceId);
      const { lastInsertRowid } = this.#db.prepare(`INSERT INTO profiles(workspace_id, email, note, kind, sort_order)
        SELECT ?, ?, ?, ?, coalesce(min(sort_order), 1) - 1 FROM profiles WHERE workspace_id = ?`).run(p.workspaceId, email, note, kind, p.workspaceId);
      const id = Number(lastInsertRowid);
      this.#setCategories(id, p.categoryIds ?? []);
      return this.profile(id);
    });
  }

  updateProfile(id: number, patch: ProfilePatch, opts: { clearNote?: boolean } = {}): Profile {
    return atomic(this.#db, () => {
      const old = this.profile(id);
      const email = patch.email === undefined ? old.email : check.name(patch.email, 320, "email");
      const note = patch.note === undefined ? old.note : check.text(patch.note, NOTE_MAX, "note");
      const color = patch.color === undefined ? old.color : check.color(patch.color);
      const kind = patch.kind === undefined ? old.kind : checkKind(patch.kind);
      noteChange(old.note, note, opts.clearNote === true);
      this.#db.prepare("UPDATE profiles SET email = ?, note = ?, color = ?, kind = ? WHERE id = ?").run(email, note, color, kind, id);
      if (patch.categoryIds) this.#setCategories(id, patch.categoryIds);
      return this.profile(id);
    });
  }

  reorderProfiles(ids: number[]): void {
    if (!ids.length) return;
    const workspace = this.profile(ids[0]!).workspaceId;
    this.#reorder("profiles", this.profiles(workspace).map((p) => p.id), ids);
  }

  /** Makes exactly these profiles of the workspace members of the category. */
  assign(workspaceId: number, categoryId: string, profileIds: number[]): void {
    atomic(this.#db, () => {
      this.#exists("categories", categoryId);
      const wanted = new Set(profileIds);
      const own = this.profiles(workspaceId);
      const ownIds = new Set(own.map((p) => p.id));
      for (const id of wanted) if (!ownIds.has(id)) throw new AppError("invalid", "profile is not in this workspace");
      for (const p of own) {
        const has = p.categoryIds.includes(categoryId);
        if (wanted.has(p.id) && !has) this.#link(p.id, categoryId);
        if (!wanted.has(p.id) && has) this.#unlink(p.id, categoryId);
      }
    });
  }

  /** One click on a category. Unlike a whole list, two quick ones do not undo each other. */
  setInCategory(profileId: number, categoryId: string, on: boolean): void {
    atomic(this.#db, () => {
      const { categoryIds } = this.profile(profileId);
      this.#exists("categories", categoryId);
      if (!on) this.#unlink(profileId, categoryId);
      else if (!categoryIds.includes(categoryId)) this.#link(profileId, categoryId);
    });
  }

  // Folders

  folders(): Folder[] {
    return (this.#db.prepare("SELECT * FROM folders ORDER BY sort_order, rowid").all() as Row[]).map((r) => ({
      id: String(r.id), name: String(r.name), color: String(r.color), collapsed: r.collapsed === 1, sortOrder: Number(r.sort_order),
    }));
  }

  createFolder(f: { name: string; color?: string }): Folder {
    const id = randomUUID();
    this.#db.prepare("INSERT INTO folders(id, name, color, sort_order) SELECT ?, ?, ?, coalesce(max(sort_order), 0) + 1 FROM folders")
      .run(id, check.name(f.name), check.color(f.color ?? ""));
    return this.#folder(id);
  }

  updateFolder(id: string, patch: Partial<Pick<Folder, "name" | "color" | "collapsed">>): Folder {
    const old = this.#folder(id);
    this.#db.prepare("UPDATE folders SET name = ?, color = ?, collapsed = ? WHERE id = ?").run(
      check.name(patch.name ?? old.name), check.color(patch.color ?? old.color), (patch.collapsed ?? old.collapsed) ? 1 : 0, id);
    return this.#folder(id);
  }

  reorderFolders(ids: string[]): void {
    this.#reorder("folders", this.folders().map((f) => f.id), ids);
  }

  // Categories

  categories(): Category[] {
    return (this.#db.prepare("SELECT * FROM categories ORDER BY sort_order, rowid").all() as Row[]).map((r) => ({
      id: String(r.id), folderId: r.folder_id === null ? null : String(r.folder_id), name: String(r.name),
      color: String(r.color), icon: r.icon === null ? null : String(r.icon), sortOrder: Number(r.sort_order),
    }));
  }

  createCategory(c: { name: string; folderId?: string | null; color?: string; icon?: string | null }): Category {
    const id = randomUUID();
    const folder = c.folderId ?? null;
    if (folder !== null) this.#exists("folders", folder);
    this.#db.prepare(`INSERT INTO categories(id, folder_id, name, color, icon, sort_order)
      SELECT ?, ?, ?, ?, ?, coalesce(max(sort_order), 0) + 1 FROM categories`)
      .run(id, folder, check.name(c.name), check.color(c.color ?? ""), check.icon(c.icon ?? null));
    return this.#category(id);
  }

  updateCategory(id: string, patch: Partial<Pick<Category, "name" | "folderId" | "color" | "icon">>): Category {
    const old = this.#category(id);
    const folder = patch.folderId === undefined ? old.folderId : patch.folderId;
    if (folder !== null) this.#exists("folders", folder);
    this.#db.prepare("UPDATE categories SET name = ?, folder_id = ?, color = ?, icon = ? WHERE id = ?").run(
      check.name(patch.name ?? old.name), folder, check.color(patch.color ?? old.color),
      patch.icon === undefined ? old.icon : check.icon(patch.icon), id);
    return this.#category(id);
  }

  reorderCategories(ids: string[]): void {
    this.#reorder("categories", this.categories().map((c) => c.id), ids);
  }

  // Shared

  #folder(id: string): Folder {
    const found = this.folders().find((f) => f.id === id);
    if (!found) throw new AppError("not-found", "folder");
    return found;
  }

  #category(id: string): Category {
    const found = this.categories().find((c) => c.id === id);
    if (!found) throw new AppError("not-found", "category");
    return found;
  }

  #exists(table: "workspaces" | "folders" | "categories", id: string | number): void {
    if (!this.#db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) throw new AppError("not-found", table);
  }

  #changed(count: number | bigint, what: string): void {
    if (Number(count) === 0) throw new AppError("not-found", what);
  }

  #reorder<T extends string | number>(table: "workspaces" | "profiles" | "folders" | "categories", current: T[], wanted: T[]): void {
    const next = check.reorderWithin(current, wanted);
    atomic(this.#db, () => {
      const set = this.#db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`);
      next.forEach((id, i) => set.run(i, id));
    });
  }

  #setCategories(profileId: number, categoryIds: string[]): void {
    const wanted = new Set(categoryIds);
    for (const id of wanted) this.#exists("categories", id);
    const now = this.profile(profileId).categoryIds;
    for (const id of now) if (!wanted.has(id)) this.#unlink(profileId, id);
    for (const id of wanted) if (!now.includes(id)) this.#link(profileId, id);
  }

  #link(profileId: number, categoryId: string): void {
    this.#db.prepare(`INSERT INTO profile_categories(profile_id, category_id, sort_order)
      SELECT ?, ?, coalesce(max(sort_order), 0) + 1 FROM profile_categories WHERE category_id = ?
      ON CONFLICT(profile_id, category_id) DO UPDATE SET assigned = 1`).run(profileId, categoryId, categoryId);
  }

  #unlink(profileId: number, categoryId: string): void {
    this.#db.prepare("UPDATE profile_categories SET assigned = 0 WHERE profile_id = ? AND category_id = ?").run(profileId, categoryId);
  }
}

function checkKind(kind: unknown): ProfileKind {
  if (kind !== "google" && kind !== "data") throw new AppError("invalid", "kind");
  return kind;
}

function toProfile(r: Row, categoryIds: string[]): Profile {
  return {
    id: Number(r.id), workspaceId: Number(r.workspace_id), email: String(r.email), note: String(r.note),
    color: String(r.color), kind: r.kind as ProfileKind, categoryIds, sortOrder: Number(r.sort_order),
  };
}

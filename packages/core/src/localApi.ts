import { Library } from "./library.ts";
import { Notes } from "./notes.ts";
import { PerCategory } from "./perCategory.ts";
import { remove } from "./remove.ts";
import { Secrets } from "./secrets.ts";
import { SettingsStore } from "./settings.ts";
import type { Store } from "./store.ts";
import { AppError, type Api, type ChangeScope } from "./types.ts";

/** The Api over the database on this PC. */
export function createLocalApi(store: Store, key: Buffer | null | (() => Buffer | null)): Api {
  const library = new Library(store);
  const inCategory = new PerCategory(store);
  const secrets = new Secrets(store, key);
  const notes = new Notes(store);
  const settings = new SettingsStore(store);
  const listeners = new Set<(scope: ChangeScope) => void>();

  const read = <A extends unknown[], R>(run: (...args: A) => R) => async (...args: A): Promise<R> => run(...args);
  const write = <A extends unknown[], R>(scope: ChangeScope, run: (...args: A) => R) => async (...args: A): Promise<R> => {
    let result: R;
    try {
      result = run(...args);
    } catch (e) {
      throw (e as Error).message === "other-home" ? new AppError("other-home") : e; // said by the database
    }
    for (const tell of [...listeners]) {
      try {
        tell(scope);
      } catch {
        // The change is already saved; one broken listener must not turn it into an error.
      }
    }
    return result;
  };

  return {
    workspaces: read(() => library.workspaces()),
    createWorkspace: write("profiles", (name) => library.createWorkspace(name)),
    renameWorkspace: write("profiles", (id, name) => library.renameWorkspace(id, name)),
    reorderWorkspaces: write("profiles", (ids) => library.reorderWorkspaces(ids)),

    profiles: read((workspaceId) => library.profiles(workspaceId)),
    profile: read((id) => library.profile(id)),
    createProfile: write("profiles", (p) => library.createProfile(p)),
    updateProfile: write("profiles", (id, patch, opts) => library.updateProfile(id, patch, opts)),
    reorderProfiles: write("profiles", (ids) => library.reorderProfiles(ids)),
    assign: write("profiles", (workspaceId, categoryId, ids) => library.assign(workspaceId, categoryId, ids)),
    setInCategory: write("profiles", (profileId, categoryId, on) => library.setInCategory(profileId, categoryId, on === true)),

    folders: read(() => library.folders()),
    createFolder: write("categories", (f) => library.createFolder(f)),
    updateFolder: write("categories", (id, patch) => library.updateFolder(id, patch)),
    reorderFolders: write("categories", (ids) => library.reorderFolders(ids)),

    categories: read(() => library.categories()),
    createCategory: write("categories", (c) => library.createCategory(c)),
    updateCategory: write("categories", (id, patch) => library.updateCategory(id, patch)),
    reorderCategories: write("categories", (ids) => library.reorderCategories(ids)),

    categoryView: read((id) => inCategory.view(id)),
    setCategoryNote: write("profiles", (profileId, categoryId, note, opts) => inCategory.setNote(profileId, categoryId, note, opts)),
    setCategoryColor: write("profiles", (profileId, categoryId, color) => inCategory.setColor(profileId, categoryId, color)),
    reorderInCategory: write("profiles", (categoryId, ids) => inCategory.reorder(categoryId, ids)),

    creds: read((profileId, categoryId) => secrets.list(profileId).filter((c) => categoryId === undefined || c.categoryId === categoryId)),
    saveCred: write("creds", (c) => secrets.save(c)),
    credSummary: read((categoryId) => secrets.summary().filter((c) => categoryId === undefined || c.categoryId === categoryId)),

    notes: read((workspaceId) => notes.list(workspaceId)),
    createNote: write("notes", (n) => notes.create(n)),
    updateNote: write("notes", (id, patch) => notes.update(id, patch)),

    remove: write("all", (kind, id) => remove(store, kind, id)),

    settings: read(() => settings.all()),
    updateSettings: write("settings", (patch) => settings.update(patch)),

    onChange(cb) {
      const own = (scope: ChangeScope) => cb(scope);
      listeners.add(own);
      return () => void listeners.delete(own);
    },
  };
}

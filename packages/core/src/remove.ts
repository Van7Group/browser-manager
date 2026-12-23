import { atomic, type Store } from "./store.ts";
import { AppError, type ItemKind } from "./types.ts";

const HOME: Record<ItemKind, string> = { workspace: "workspaces", folder: "folders", category: "categories", profile: "profiles", cred: "creds", note: "notes" };

/** For good. What belongs to the item goes with it; categories of a folder stay without a folder. */
export function remove({ db }: Store, kind: ItemKind, id: number | string): void {
  atomic(db, () => {
    const table = HOME[kind];
    if (!table) throw new AppError("invalid", "kind");
    if (kind === "workspace") {
      if (Number(db.prepare("SELECT count(*) n FROM workspaces").get()!.n) < 2) throw new AppError("invalid", "the last workspace cannot be deleted");
      db.prepare("INSERT OR IGNORE INTO removed(uid) SELECT uid FROM workspaces WHERE id = ?").run(id); // linked computers have to be told
    }
    if (!Number(db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id).changes)) throw new AppError("not-found", kind);
  });
}

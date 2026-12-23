import type { DatabaseSync } from "node:sqlite";
import * as check from "./check.ts";
import type { Store } from "./store.ts";
import { AppError, type Note, type NotePatch } from "./types.ts";

export class Notes {
  #db: DatabaseSync;
  constructor(store: Store) {
    this.#db = store.db;
  }

  list(workspaceId: number): Note[] {
    return this.#db.prepare("SELECT * FROM notes WHERE workspace_id = ? ORDER BY pinned DESC, updated_at DESC, id DESC").all(workspaceId).map(toNote);
  }

  create(n: { workspaceId: number } & NotePatch): Note {
    if (!this.#db.prepare("SELECT 1 FROM workspaces WHERE id = ?").get(n.workspaceId)) throw new AppError("not-found", "workspace");
    const { lastInsertRowid } = this.#db.prepare("INSERT INTO notes(workspace_id, title, body, color, pinned, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(n.workspaceId, title(n.title ?? ""), body(n.body ?? ""), check.color(n.color ?? ""), n.pinned ? 1 : 0, new Date().toISOString());
    return this.#get(Number(lastInsertRowid));
  }

  update(id: number, patch: NotePatch): Note {
    const old = this.#get(id);
    const next = { title: title(patch.title ?? old.title), body: body(patch.body ?? old.body) };
    const edited = next.title !== old.title || next.body !== old.body;
    this.#db.prepare("UPDATE notes SET title = ?, body = ?, color = ?, pinned = ?, updated_at = ? WHERE id = ?").run(
      next.title, next.body, check.color(patch.color ?? old.color), (patch.pinned ?? old.pinned) ? 1 : 0,
      edited ? new Date().toISOString() : old.updatedAt, id);
    return this.#get(id);
  }

  #get(id: number): Note {
    const row = this.#db.prepare("SELECT * FROM notes WHERE id = ?").get(id);
    if (!row) throw new AppError("not-found", "note");
    return toNote(row);
  }
}

const title = (v: unknown) => check.text(v, 200, "title");
const body = (v: unknown) => check.text(v, 100_000, "text");

function toNote(r: Record<string, unknown>): Note {
  return {
    id: Number(r.id), workspaceId: Number(r.workspace_id), title: String(r.title), body: String(r.body),
    color: String(r.color), pinned: r.pinned === 1, updatedAt: String(r.updated_at),
  };
}

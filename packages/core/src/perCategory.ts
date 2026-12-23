import type { DatabaseSync } from "node:sqlite";
import * as check from "./check.ts";
import { NOTE_MAX, noteChange } from "./noteChange.ts";
import { atomic, type Store } from "./store.ts";
import { AppError, type CategoryView } from "./types.ts";

/** The note, color and order a profile has inside a category, separate from its general ones. */
export class PerCategory {
  #db: DatabaseSync;
  constructor(store: Store) {
    this.#db = store.db;
  }

  view(categoryId: string): CategoryView[] {
    if (!this.#db.prepare("SELECT 1 FROM categories WHERE id = ?").get(categoryId)) throw new AppError("not-found", "category");
    return this.#db.prepare(`SELECT profile_id, note, color, sort_order FROM profile_categories
      WHERE category_id = ? AND assigned = 1 ORDER BY sort_order, profile_id`).all(categoryId)
      .map((r) => ({ profileId: Number(r.profile_id), note: String(r.note), color: String(r.color), sortOrder: Number(r.sort_order) }));
  }

  setNote(profileId: number, categoryId: string, note: string, opts: { clear?: boolean } = {}): void {
    const next = check.text(note, NOTE_MAX, "note");
    atomic(this.#db, () => {
      const row = this.#db.prepare("SELECT note FROM profile_categories WHERE profile_id = ? AND category_id = ? AND assigned = 1").get(profileId, categoryId);
      if (!row) throw new AppError("not-found", "profile in category");
      noteChange(String(row.note), next, opts.clear === true);
      this.#db.prepare("UPDATE profile_categories SET note = ? WHERE profile_id = ? AND category_id = ?").run(next, profileId, categoryId);
    });
  }

  setColor(profileId: number, categoryId: string, color: string): void {
    const { changes } = this.#db.prepare("UPDATE profile_categories SET color = ? WHERE profile_id = ? AND category_id = ? AND assigned = 1")
      .run(check.color(color), profileId, categoryId);
    if (Number(changes) === 0) throw new AppError("not-found", "profile in category");
  }

  reorder(categoryId: string, profileIds: number[]): void {
    atomic(this.#db, () => {
      const next = check.reorderWithin(this.view(categoryId).map((v) => v.profileId), profileIds);
      const set = this.#db.prepare("UPDATE profile_categories SET sort_order = ? WHERE profile_id = ? AND category_id = ?");
      next.forEach((id, i) => set.run(i, id, categoryId));
    });
  }
}

import type { DatabaseSync } from "node:sqlite";
import * as check from "./check.ts";
import { atomic, type Store } from "./store.ts";
import { AppError, type Settings } from "./types.ts";

const PREFIX = "ui.";

/** Choices made in the interface. The program's own records in the same table stay hidden. */
export class SettingsStore {
  #db: DatabaseSync;
  constructor(store: Store) {
    this.#db = store.db;
  }

  all(): Settings {
    const rows = this.#db.prepare("SELECT key, value FROM settings WHERE substr(key, 1, 3) = ?").all(PREFIX);
    return Object.fromEntries(rows.map((r) => [String(r.key).slice(PREFIX.length), JSON.parse(String(r.value))]));
  }

  update(patch: Settings): void {
    atomic(this.#db, () => {
      const set = this.#db.prepare("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
      for (const [key, value] of Object.entries(patch)) {
        if (!["string", "number", "boolean"].includes(typeof value)) throw new AppError("invalid", "setting value");
        set.run(PREFIX + check.name(key, 80, "setting"), check.text(JSON.stringify(value), 10_000, "setting value"));
      }
    });
  }
}

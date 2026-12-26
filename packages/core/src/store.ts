import { existsSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AppError } from "./types.ts";

export interface Store {
  db: DatabaseSync;
  path: string;
  close(): void;
}

export const SCHEMA_VERSION = 3;

/** MIGRATIONS[n] turns a database of version n into version n + 1. */
const MIGRATIONS = [
  `
  CREATE TABLE workspaces(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE profiles(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'google' CHECK (kind IN ('google', 'data')),
    sort_order INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX profiles_by_workspace ON profiles(workspace_id, sort_order);
  CREATE TABLE folders(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '',
    collapsed INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE categories(
    id TEXT PRIMARY KEY, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '', icon TEXT, sort_order INTEGER NOT NULL DEFAULT 0);
  -- assigned = 0 keeps the note, color and order of a profile that left the category
  CREATE TABLE profile_categories(
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    assigned INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile_id, category_id));
  CREATE INDEX profile_categories_by_category ON profile_categories(category_id, sort_order);
  CREATE TABLE creds(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    category_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
    label TEXT NOT NULL, fields TEXT NOT NULL);
  CREATE INDEX creds_by_profile ON creds(profile_id);
  CREATE TABLE notes(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
  CREATE TABLE note_history(
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, profile_id INTEGER NOT NULL,
    category_id TEXT, before TEXT NOT NULL, after TEXT NOT NULL);
  CREATE INDEX note_history_by_profile ON note_history(profile_id, category_id);
  CREATE TABLE trash(
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL,
    deleted_at TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO workspaces(name) VALUES ('My PC');
  `,
  `
  -- uid is the same on every linked computer. home: the computer where the workspace is changed, NULL is this one.
  ALTER TABLE workspaces ADD COLUMN uid TEXT;
  ALTER TABLE workspaces ADD COLUMN home TEXT;
  ALTER TABLE workspaces ADD COLUMN epoch INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE workspaces ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE workspaces ADD COLUMN mark TEXT NOT NULL DEFAULT '';
  ALTER TABLE profiles ADD COLUMN uid TEXT;
  UPDATE workspaces SET uid = lower(hex(randomblob(16)));
  UPDATE profiles SET uid = lower(hex(randomblob(16)));
  CREATE UNIQUE INDEX workspaces_by_uid ON workspaces(uid);
  CREATE UNIQUE INDEX profiles_by_uid ON profiles(uid);
  CREATE TRIGGER workspaces_uid AFTER INSERT ON workspaces WHEN NEW.uid IS NULL BEGIN UPDATE workspaces SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id; END;
  CREATE TRIGGER profiles_uid AFTER INSERT ON profiles WHEN NEW.uid IS NULL BEGIN UPDATE profiles SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id; END;
  -- made = 1: the category exists here only because it came from another computer
  CREATE TABLE link_categories(
    remote TEXT PRIMARY KEY, local TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE, made INTEGER NOT NULL);
  -- A workspace of another computer can only be looked at.
  CREATE TRIGGER profiles_home_i BEFORE INSERT ON profiles WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (NEW.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER profiles_home_u BEFORE UPDATE ON profiles WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (OLD.workspace_id, NEW.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER profiles_home_d BEFORE DELETE ON profiles WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (OLD.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER notes_home_i BEFORE INSERT ON notes WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (NEW.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER notes_home_u BEFORE UPDATE ON notes WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (OLD.workspace_id, NEW.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER notes_home_d BEFORE DELETE ON notes WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN (OLD.workspace_id) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER creds_home_i BEFORE INSERT ON creds WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = NEW.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER creds_home_u BEFORE UPDATE ON creds WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = OLD.profile_id), (SELECT workspace_id FROM profiles WHERE id = NEW.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER creds_home_d BEFORE DELETE ON creds WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = OLD.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER profile_categories_home_i BEFORE INSERT ON profile_categories WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = NEW.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER profile_categories_home_u BEFORE UPDATE OF profile_id, category_id, assigned, note, color ON profile_categories WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = OLD.profile_id), (SELECT workspace_id FROM profiles WHERE id = NEW.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER profile_categories_home_d BEFORE DELETE ON profile_categories WHEN EXISTS(SELECT 1 FROM workspaces WHERE id IN ((SELECT workspace_id FROM profiles WHERE id = OLD.profile_id)) AND home IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER workspaces_home_u BEFORE UPDATE OF name ON workspaces WHEN OLD.home IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  CREATE TRIGGER workspaces_home_d BEFORE DELETE ON workspaces WHEN OLD.home IS NOT NULL AND NOT EXISTS(SELECT 1 FROM settings WHERE key = 'link.applying') BEGIN SELECT RAISE(ABORT, 'other-home'); END;
  `,
  `
  DROP TABLE trash;
  DROP TABLE note_history;
  -- Own workspaces that were deleted: linked computers have to be told.
  CREATE TABLE removed(uid TEXT PRIMARY KEY);
  `,
];

function readVersion(db: DatabaseSync): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

/** Runs work as one unit: either everything is saved or nothing. Nested calls join the outer one. */
export function atomic<T>(db: DatabaseSync, work: () => T): T {
  if (db.isTransaction) return work();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

function checkNotNewer(file: string): void {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const found = readVersion(db);
    if (found > SCHEMA_VERSION) throw new AppError("newer-data", `Data version ${found} needs a newer program`);
  } finally {
    db.close();
  }
}

export function openStore(file: string): Store {
  const existed = existsSync(file) && statSync(file).size > 0;
  if (existed) checkNotNewer(file);
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON");
    const from = readVersion(db);
    if (from < SCHEMA_VERSION) {
      if (existed) {
        const copy = `${file}.v${from}.bak`;
        rmSync(copy, { force: true });
        db.prepare("VACUUM INTO ?").run(copy);
      }
      atomic(db, () => {
        for (const step of MIGRATIONS.slice(from)) db.exec(step);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    }
  } catch (e) {
    db.close();
    throw e;
  }
  return { db, path: file, close: () => void (db.isOpen && db.close()) };
}

/** One file with everything that is stored now. It appears under its name only when it is whole. */
export function copyStore({ db, path }: Store, to: string): void {
  const folder = (file: string) => realpathSync.native(dirname(file)).toLowerCase();
  if (folder(to) === folder(path)) throw new AppError("data-here", "the data itself is here");
  const part = `${to}.part`;
  rmSync(part, { force: true });
  try {
    db.prepare("VACUUM INTO ?").run(part);
    const copy = new DatabaseSync(part);
    try {
      const [answer] = copy.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
      if (answer?.integrity_check !== "ok") throw new Error("the copy is damaged");
    } finally {
      copy.close();
    }
    renameSync(part, to);
  } finally {
    rmSync(part, { force: true });
  }
}

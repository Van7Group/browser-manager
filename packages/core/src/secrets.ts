import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import * as check from "./check.ts";
import { atomic, type Store } from "./store.ts";
import { AppError, type CredField, type CredSet } from "./types.ts";

const PREFIX = "enc:v2:";
const CHECK = "key_check";

/** Passwords. Each record is tied to its own id and profile, so it cannot be swapped with another. */
export class Secrets {
  #db: DatabaseSync;
  #key: () => Buffer | null;
  #checked = false;

  /** Without a key passwords stay locked and nothing can be written over them. */
  constructor(store: Store, source: Buffer | null | (() => Buffer | null)) {
    const key = typeof source === "function" ? source : () => source;
    const first = key();
    if (first && first.length !== 32) throw new AppError("invalid", "key must be 32 bytes");
    this.#db = store.db;
    this.#key = key;
  }

  list(profileId: number): CredSet[] {
    this.#needKey();
    const rows = this.#db.prepare("SELECT * FROM creds WHERE profile_id = ? ORDER BY id").all(profileId);
    return rows.map((r) => ({
      id: Number(r.id), profileId, categoryId: r.category_id === null ? null : String(r.category_id), label: String(r.label),
      fields: JSON.parse(this.#open(String(r.fields), aad(Number(r.id), profileId))) as CredField[],
    }));
  }

  save(c: Omit<CredSet, "id"> & { id?: number }): number {
    const label = check.name(c.label, 80, "label");
    const fields = JSON.stringify(checkFields(c.fields));
    return atomic(this.#db, () => {
      this.#checkKey();
      if (!this.#db.prepare("SELECT 1 FROM profiles WHERE id = ?").get(c.profileId)) throw new AppError("not-found", "profile");
      if (c.categoryId !== null && !this.#db.prepare("SELECT 1 FROM categories WHERE id = ?").get(c.categoryId)) throw new AppError("not-found", "category");
      let id = c.id;
      if (id === undefined) {
        id = Number(this.#db.prepare("INSERT INTO creds(profile_id, label, fields) VALUES (?, '', '')").run(c.profileId).lastInsertRowid);
      } else {
        const old = this.#db.prepare("SELECT profile_id, fields FROM creds WHERE id = ?").get(id);
        if (!old) throw new AppError("not-found", "password");
        if (Number(old.profile_id) !== c.profileId) throw new AppError("invalid", "password belongs to another profile");
        this.#open(String(old.fields), aad(id, c.profileId)); // never replace what we cannot read
      }
      this.#db.prepare("UPDATE creds SET category_id = ?, label = ?, fields = ? WHERE id = ?").run(c.categoryId, label, this.#seal(fields, aad(id, c.profileId)), id);
      return id;
    });
  }

  /** Which profiles have passwords, without reading them. */
  summary(): { profileId: number; categoryId: string | null }[] {
    return this.#db.prepare("SELECT DISTINCT profile_id, category_id FROM creds ORDER BY profile_id, category_id").all()
      .map((r) => ({ profileId: Number(r.profile_id), categoryId: r.category_id === null ? null : String(r.category_id) }));
  }

  #needKey(): Buffer {
    const key = this.#key();
    if (!key) throw new AppError("secrets-locked", "There is no key for passwords");
    return key;
  }

  #checkKey(): void {
    if (this.#checked) return;
    const row = this.#db.prepare("SELECT value FROM settings WHERE key = ?").get(CHECK);
    if (row) this.#open(String(row.value), CHECK);
    else this.#db.prepare("INSERT INTO settings(key, value) VALUES (?, ?)").run(CHECK, this.#seal("ok", CHECK));
    this.#checked = row !== undefined;
  }

  #seal(plain: string, tied: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.#needKey(), iv).setAAD(Buffer.from(tied));
    return PREFIX + Buffer.concat([iv, c.update(plain, "utf8"), c.final(), c.getAuthTag()]).toString("base64");
  }

  #open(stored: string, tied: string): string {
    const key = this.#needKey();
    try {
      if (!stored.startsWith(PREFIX)) throw new Error("unknown format");
      const raw = Buffer.from(stored.slice(PREFIX.length), "base64");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(tied));
      d.setAuthTag(raw.subarray(-16));
      return Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString("utf8");
    } catch {
      throw new AppError("secrets-locked", "Passwords cannot be read with this key");
    }
  }
}

const aad = (id: number, profileId: number) => `cred:${id}:${profileId}`;

function checkFields(fields: unknown): CredField[] {
  if (!Array.isArray(fields) || fields.length > 50) throw new AppError("invalid", "up to 50 fields expected");
  return fields.map((f: Partial<CredField> | null) => ({
    name: check.text(f?.name, 80, "field name"), value: check.text(f?.value, 10_000, "field value"), secret: f?.secret === true,
  }));
}

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { AppError } from "@browser-manager/core";

/** The part of Electron's safeStorage used here; on Windows it ties the key to the user account. */
export interface SafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export const KEY_FILE = "passwords.key";

export interface Vault {
  key: Buffer;
  /** Passwords may be written only after this: until then a power cut would lose the key together with them. */
  ready: Promise<void>;
}

/** A damaged or foreign key file is never replaced: it may still open the passwords on the right account. */
export function openVault(dir: string, safe: SafeStorage, pause = 100, limit = 180_000): Vault {
  const file = join(dir, KEY_FILE);
  if (!safe.isEncryptionAvailable()) throw new AppError("secrets-locked", "Windows encryption is not available");
  if (existsSync(file)) return { key: read(file, safe), ready: Promise.resolve() };
  const key = randomBytes(32);
  const ready = (async () => {
    for (const end = Date.now() + limit; !windowsPartSaved(dir); await setTimeout(pause)) {
      if (Date.now() > end) throw new AppError("secrets-locked", "Windows encryption was not saved");
    }
    create(file, safe, key);
  })();
  ready.catch(() => {}); // whoever saves a password gets the error
  return { key, ready };
}

/** safeStorage keeps its own key, protected by Windows, in this file and writes it some seconds after the first start. */
function windowsPartSaved(dir: string): boolean {
  try {
    return Boolean(JSON.parse(readFileSync(join(dir, "Local State"), "utf8")).os_crypt?.encrypted_key);
  } catch {
    return false;
  }
}

function create(file: string, safe: SafeStorage, key: Buffer): void {
  const part = `${file}.${process.pid}.part`;
  try {
    const fd = openSync(part, "wx", 0o600);
    try {
      writeSync(fd, safe.encryptString(key.toString("base64")));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(part, file); // unlike rename, fails if a key has appeared meanwhile
  } finally {
    rmSync(part, { force: true });
  }
  if (!read(file, safe).equals(key)) throw new AppError("secrets-locked", "The key file is not the one just written");
}

function read(file: string, safe: SafeStorage): Buffer {
  let key: Buffer;
  try {
    key = Buffer.from(safe.decryptString(readFileSync(file)), "base64");
  } catch {
    throw new AppError("secrets-locked", "The key file cannot be read");
  }
  if (key.length !== 32) throw new AppError("secrets-locked", "The key file is damaged");
  return key;
}

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { AppError } from "@browser-manager/core";
import { CHROME_KEY, plainPath, profileEntries } from "./profileFiles.ts";
import type { Dpapi } from "../chrome/dpapi.ts";
import { writeSafely } from "../safely.ts";

export interface FileInfo { name: string; size: number; hash: string }
export interface Manifest { files: FileInfo[] }
/** Somewhere a whole profile can be taken from: the copies on this computer or another computer. */
export interface Source { manifest(uid: string): Promise<Manifest | null>; blob(uid: string, hash: string): Promise<AsyncIterable<Buffer>> }

const HASH = /^[0-9a-f]{64}$/;
const sha = async (data: AsyncIterable<Buffer>) => { const h = createHash("sha256"); for await (const p of data) h.update(p); return h.digest("hex"); };

export function checkManifest(m: unknown): Manifest {
  const files = (m as Manifest | null)?.files, seen = new Set<string>();
  if (!Array.isArray(files) || files.length > 200_000) throw new AppError("invalid", "list of files");
  for (const f of files) {
    const id = String(f?.name).toLowerCase();
    if (typeof f?.name !== "string" || !plainPath(f.name) || !(f.name === CHROME_KEY || f.name.startsWith("Default/")) || seen.has(id)
      || !HASH.test(f.hash) || !Number.isSafeInteger(f.size) || f.size < 0) throw new AppError("invalid", "list of files");
    seen.add(id);
  }
  return { files: files.map(({ name, size, hash }) => ({ name, size, hash })) };
}

/** Reads a closed profile. `Local State` stays here: only the key for sign-ins goes along, and the other computer closes it with its own Windows. */
export async function describe(root: string, dpapi: Dpapi, step: () => void = () => {}) {
  const prefix = "profiles/1/", entries = (await profileEntries(root, 1, dpapi)).map((e) => ({ ...e, name: e.name.slice(prefix.length) })).filter((e) => e.name !== "Local State");
  const files: FileInfo[] = [];
  for (const e of entries) {
    step();
    files.push({ name: e.name, size: e.size, hash: await sha(e.read()) });
  }
  const byHash = new Map(files.map((f, i) => [f.hash, entries[i]!]));
  return { manifest: { files } satisfies Manifest, read: (hash: string) => byHash.get(hash)!.read() };
}

/** Copies of profiles whose home is another computer. A copy changes as a whole or not at all. */
export function createCopies(dir: string, key: () => Buffer | null) {
  const rootOf = (uid: string) => { if (!/^[0-9a-f]{32}$/.test(uid)) throw new AppError("invalid", "uid"); return join(dir, uid); };
  const blobOf = (uid: string, hash: string) => { if (!HASH.test(hash)) throw new AppError("invalid", "hash"); return join(rootOf(uid), "files", hash); };
  const listOf = (uid: string) => join(rootOf(uid), "list.json");
  const secret = () => { const k = key(); if (!k) throw new AppError("secrets-locked", "the program is locked"); return k; };
  const manifest = (uid: string): Manifest | null => (existsSync(listOf(uid)) ? checkManifest(JSON.parse(readFileSync(listOf(uid), "utf8"))) : null);
  const sizeOf = (f: FileInfo) => f.size + (f.name === CHROME_KEY ? 28 : 0);
  const has = (uid: string, f: FileInfo) => { try { return statSync(blobOf(uid, f.hash)).size === sizeOf(f); } catch { return false; } };
  return {
    manifest,
    /** Hashes that are still needed for this list. */
    missing(uid: string, wanted: Manifest): string[] {
      const lack = wanted.files.filter((f) => !has(uid, f));
      mkdirSync(join(rootOf(uid), "files"), { recursive: true });
      const disk = statfsSync(dir);
      if (disk.bavail * disk.bsize < lack.reduce((sum, f) => sum + f.size, 0) + 50_000_000) throw new AppError("no-space", "not enough space");
      return [...new Set(lack.map((f) => f.hash))];
    },
    async put(uid: string, f: FileInfo, data: AsyncIterable<Buffer>): Promise<void> {
      const to = blobOf(uid, f.hash), part = `${to}.${randomBytes(4).toString("hex")}.part`, h = createHash("sha256");
      let size = 0;
      const checked = async function* () { for await (const p of data) { if ((size += p.length) > f.size) throw new AppError("damaged", "too long"); h.update(p); yield p; } };
      try {
        mkdirSync(dirname(to), { recursive: true });
        if (f.name === CHROME_KEY) { // the key for sign-ins never lies open
          const parts: Buffer[] = [];
          for await (const p of checked()) parts.push(p);
          const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv).setAAD(Buffer.from(uid));
          writeSafely(part, Buffer.concat([iv, c.update(Buffer.concat(parts)), c.final(), c.getAuthTag()]));
        } else await pipeline(checked, createWriteStream(part, { flags: "wx", flush: true }));
        if (size !== f.size || h.digest("hex") !== f.hash) throw new AppError("damaged", "the file came changed");
        renameSync(part, to);
      } catch (e) {
        rmSync(part, { force: true });
        throw e;
      }
    },
    commit(uid: string, m: Manifest): void {
      if (m.files.some((f) => !has(uid, f))) throw new AppError("damaged", "not every file has come");
      writeSafely(listOf(uid), JSON.stringify(m));
      const used = new Set(m.files.map((f) => f.hash));
      for (const name of readdirSync(join(rootOf(uid), "files"))) if (!used.has(name)) rmSync(join(rootOf(uid), "files", name), { force: true });
    },
    async blob(uid: string, hash: string): Promise<AsyncIterable<Buffer>> {
      const f = manifest(uid)?.files.find((x) => x.hash === hash);
      if (!f) throw new AppError("not-found", "file");
      if (f.name !== CHROME_KEY) return createReadStream(blobOf(uid, hash));
      const raw = readFileSync(blobOf(uid, hash)), d = createDecipheriv("aes-256-gcm", secret(), raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(uid));
      d.setAuthTag(raw.subarray(-16));
      const open = Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]);
      return (async function* () { yield open; })();
    },
    /** Copies of profiles that are no more. */
    sweep(known: Set<string>): void {
      if (existsSync(dir)) for (const uid of readdirSync(dir)) if (/^[0-9a-f]{32}$/.test(uid) && !known.has(uid)) rmSync(rootOf(uid), { recursive: true, force: true });
    },
    drop(uid: string): void {
      rmSync(listOf(uid), { force: true }); // without the list the rest means nothing
      rmSync(rootOf(uid), { recursive: true, force: true });
    },
  };
}
export type Copies = ReturnType<typeof createCopies>;

/** Puts a whole profile from a source into the folder of profiles. Chrome never sees a half: the folders are swapped at the end. False: the source has nothing. */
export async function fetchProfile(source: Source, uid: string, place: string, id: number, dpapi: Dpapi): Promise<boolean> {
  const target = join(place, String(id)), fresh = join(place, `.browser-manager-new-${id}`), old = join(place, `.browser-manager-old-${id}`);
  if (!existsSync(target) && existsSync(old)) renameSync(old, target); // the power went off between the two renames
  await rm(fresh, { recursive: true, force: true });
  await rm(old, { recursive: true, force: true });
  const list = await source.manifest(uid);
  if (!list) return false;
  const { files } = checkManifest(list), disk = statfsSync(place);
  if (disk.bavail * disk.bsize < files.reduce((sum, f) => sum + f.size, 0) + 50_000_000) throw new AppError("no-space", "not enough space");
  try {
    mkdirSync(join(fresh, "Default"), { recursive: true });
    for (const f of files) {
      const h = createHash("sha256"), parts: Buffer[] = [], data = await source.blob(uid, f.hash);
      const checked = async function* () { for await (const p of data) { h.update(p); yield p; } };
      if (f.name === CHROME_KEY) {
        for await (const p of checked()) parts.push(p);
        const wrapped = Buffer.concat([Buffer.from("DPAPI"), dpapi.protect(Buffer.concat(parts))]).toString("base64");
        writeSafely(join(fresh, "Local State"), JSON.stringify({ os_crypt: { encrypted_key: wrapped } }));
      } else {
        const to = join(fresh, f.name);
        mkdirSync(dirname(to), { recursive: true });
        await pipeline(checked, createWriteStream(to, { flags: "wx", flush: true }));
      }
      if (h.digest("hex") !== f.hash) throw new AppError("damaged", "a file came changed");
    }
    if (existsSync(target)) renameSync(target, old);
    renameSync(fresh, target);
  } catch (e) {
    await rm(fresh, { recursive: true, force: true }).catch(() => {});
    if (!existsSync(target) && existsSync(old)) renameSync(old, target);
    throw e;
  }
  await rm(old, { recursive: true, force: true }).catch(() => {});
  return true;
}

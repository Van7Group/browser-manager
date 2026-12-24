import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "@browser-manager/core";
import type { Dpapi } from "../chrome/dpapi.ts";
import { walk } from "../walk.ts";

/** What makes a profile itself: sign-ins, bookmarks, extensions, data of sites. Everything else Chrome builds again. */
const FILES = ["Bookmarks", "Login Data", "Login Data For Account", "Web Data", "Preferences", "Secure Preferences", "History", "Favicons", "Top Sites", "Shortcuts", "Extension Cookies", "Google Profile Picture.png"];
const FOLDERS = ["Network", "Local Storage", "IndexedDB", "Sessions", "Extensions", "Local Extension Settings", "Sync Extension Settings", "Managed Extension Settings", "Extension State", "Extension Rules", "Extension Scripts", "Web Applications", "databases"];
export interface Entry { name: string; size: number; read(): AsyncIterable<Buffer> }

export const CHROME_KEY = "chrome.key";

export const fromFile = (name: string, path: string, size: number): Entry => ({
  name, size, read: () => (size ? createReadStream(path, { end: size - 1, highWaterMark: 1 << 18 }) : (async function* () {})()),
});
export const fromBytes = (name: string, data: Buffer): Entry => ({ name, size: data.length, read: async function* () { yield data; } });

/** Only "there is no such file" is normal. Anything else would silently leave out a part of the profile. */
const absent = <T>(value: T) => (e: NodeJS.ErrnoException): T => {
  if (e.code === "ENOENT") return value;
  throw e;
};

/** "damaged": the key of Chrome cannot be opened, so the sign-ins would be lost. */
export async function profileEntries(root: string, id: number, dpapi: Dpapi): Promise<Entry[]> {
  const out: Entry[] = [], prefix = `profiles/${id}`;
  await lstat(root); // an absent disk is not an empty profile
  const add = async (rel: string) => {
    const stat = await lstat(join(root, rel)).catch(absent(null));
    if (stat?.isFile()) out.push(fromFile(`${prefix}/${rel}`, join(root, rel), stat.size));
  };
  for (const name of FILES) for (const tail of ["", "-journal", "-wal"]) await add(`Default/${name}${tail}`);
  for (const folder of FOLDERS) {
    const top = join(root, "Default", folder);
    const names: string[] = [];
    await (async () => { for await (const name of walk(top)) names.push(name); })().catch(absent(undefined));
    for (const name of names) await add(`Default/${folder}/${name}`);
  }
  const text = await readFile(join(root, "Local State"), "utf8").catch(absent("null"));
  const unusable = <T>(work: () => T): T => { try { return work(); } catch (e) { throw new AppError("damaged", (e as Error).message); } };
  const state = unusable(() => JSON.parse(text));
  const wrapped = Buffer.from(String(state?.os_crypt?.encrypted_key ?? ""), "base64");
  if (wrapped.subarray(0, 5).toString() === "DPAPI") {
    // Without its key the sign-ins of this profile could be read only on this computer.
    out.push(fromBytes(`${prefix}/${CHROME_KEY}`, unusable(() => dpapi.unprotect(wrapped.subarray(5)))));
    delete state.os_crypt.encrypted_key;
    delete state.os_crypt.app_bound_encrypted_key;
    out.push(fromBytes(`${prefix}/Local State`, Buffer.from(JSON.stringify(state))));
  }
  return out;
}

const plain = (p: string) => p.length > 0 && p.length < 256 && !/[\\:*?"<>|\u0000-\u001f]/.test(p) && !/[. ]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p);
/** A path that stays inside its folder on Windows. */
export const plainPath = (path: string) => path.split("/").every(plain);

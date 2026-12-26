import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { cp, lstat, open, readdir, readFile, rename, rm, statfs } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { AppError, type OldFolder, type Place } from "@browser-manager/core";
import { writeSafely } from "./safely.ts";
import { walk } from "./walk.ts";

/** Lies inside the folder with profiles and proves that it is the right one, not another disk under the same letter. */
export const MARK = "browser-manager.json";
const OWN_NAME = "Browser Manager profiles";
/** Folders for unfinished work get a name nobody else would give, so they can be removed without looking. */
const TEMP = ".browser-manager-";
interface Saved {
  dir: string;
  id: string;
  forget: number[];
  /** Our folders with TEMP names that still have to be removed. */
  waste?: string[];
  /** The former folder, when something kept it from going away after a move. */
  left?: string | null;
  /** Marks of folders that were lost and replaced by an empty one. */
  past?: string[];
}

export function openPlace(dataDir: string, hooks: { copied?: (dir: string) => void } = {}) {
  const file = join(dataDir, "place.json");
  let now: Saved = existsSync(file) ? read() : begin();
  let moving = false;

  /** A spoiled record says nothing about where the profiles are. An empty id fits no folder, so the person has to show it: the settings ask for this. */
  function read(): Saved {
    try {
      const was = JSON.parse(readFileSync(file, "utf8")) as Saved;
      if (typeof was.dir !== "string" || typeof was.id !== "string" || !Array.isArray(was.forget)) throw new Error("it is not complete");
      return was;
    } catch (e) {
      console.error("place.json:", (e as Error).message);
      copyFileSync(file, `${file}.bad`);
      const lost = { dir: join(dataDir, "profiles"), id: "", forget: [] };
      write(lost);
      return lost;
    }
  }
  function save(next: Saved): void {
    write(next);
    now = next;
  }
  function write(next: Saved): void {
    writeSafely(file, JSON.stringify(next));
  }
  function begin(): Saved {
    const dir = join(dataDir, "profiles");
    mkdirSync(dir, { recursive: true });
    const first = { dir, id: markOf(dir) ?? randomUUID(), forget: [] };
    writeFileSync(join(dir, MARK), JSON.stringify({ id: first.id }));
    write(first);
    return first;
  }
  function markOf(dir: string): string | null {
    try {
      return JSON.parse(readFileSync(join(dir, MARK), "utf8")).id;
    } catch {
      return null;
    }
  }
  function dir(): string {
    if (markOf(now.dir) !== now.id) throw new AppError("folder-missing", now.dir);
    return now.dir;
  }

  function targetIn(to: string): string {
    if (!isAbsolute(to)) throw new AppError("folder-bad", "not a full path");
    const free = (d: string) => !existsSync(d) || readdirSync(d).length === 0;
    const target = free(to) && dirname(resolve(to)) !== resolve(to) ? resolve(to) : join(resolve(to), OWN_NAME);
    const inside = (a: string, b: string) => { const r = relative(a.toLowerCase(), b.toLowerCase()); return !r.startsWith("..") && !isAbsolute(r); };
    if (inside(now.dir, target) || inside(now.dir, resolve(to)) || !free(target)) throw new AppError("folder-bad", "this folder is in use");
    return target;
  }

  /** Removes what moves left behind. What cannot go now waits for the next start. */
  async function tidy(): Promise<void> {
    if (now.left && now.left !== now.dir && markOf(now.left) === now.id) {
      if (markOf(now.dir) !== now.id) return; // the new folder is out of reach: the old one may be the last
      try {
        // Fails while a single file inside is open, so a working Chrome never loses its files.
        const away = join(dirname(now.left), `${TEMP}${randomUUID().slice(0, 8)}`);
        save({ ...now, waste: [...(now.waste ?? []), away] });
        renameSync(now.left, away);
        save({ ...now, left: null });
      } catch {
        // Shown in the settings.
      }
    } else if (now.left) save({ ...now, left: null });
    for (const folder of now.waste ?? []) {
      if (basename(folder).startsWith(TEMP)) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      if (!basename(folder).startsWith(TEMP) || !existsSync(folder)) save({ ...now, waste: now.waste!.filter((w) => w !== folder) });
    }
  }

  return {
    dir,
    isMoving: () => moving,
    /** Measuring reads every file, so it is asked for only by the settings page. */
    async info(): Promise<Place> {
      const ok = markOf(now.dir) === now.id;
      const rest = { dir: now.dir, ok, moving, left: now.left ?? null };
      if (!ok || moving) return { ...rest, used: null, free: null }; // counting again and again would only slow the move down
      const [files, disk] = await Promise.all([sizes(now.dir), statfs(now.dir)]);
      return { ...rest, used: total(files), free: disk.bavail * disk.bsize };
    },
    /** The old folder goes away only after the copy has been compared with it and written to the disk. Every Chrome must be closed. */
    async move(to: string, inUse: () => boolean = () => false): Promise<void> {
      if (moving) throw new AppError("moving", "already moving");
      if (isAbsolute(to) && markOf(now.dir) !== now.id && markOf(to) && (markOf(to) === now.id || !now.id)) return save({ ...now, dir: resolve(to), id: markOf(to)! }); // the same disk under another letter, or shown after the record was spoiled
      if (isAbsolute(to) && now.past?.includes(markOf(to) ?? "")) throw new AppError("folder-known", "former profiles are here");
      const from = dir(), target = targetIn(to), parent = dirname(target);
      moving = true;
      try {
        const files = await sizes(from);
        files.delete(MARK);
        mkdirSync(parent, { recursive: true });
        const disk = await statfs(parent);
        if (disk.bavail * disk.bsize < total(files) * 1.05) throw new AppError("no-space", "not enough space");
        const part = mkdtempSync(join(parent, TEMP));
        save({ ...now, waste: [...(now.waste ?? []), part] });
        try {
          await cp(from, part, { recursive: true, preserveTimestamps: true, filter: (path) => path !== join(from, MARK) });
          hooks.copied?.(part);
          const copy = await sizes(part);
          if (copy.size !== files.size || [...files].some(([name, size]) => copy.get(name) !== size)) throw new Error("the copy differs");
          await flush([...copy.keys()].map((name) => join(part, name)));
          if (inUse()) throw new AppError("profile-open", "a profile was opened meanwhile");
          writeSafely(join(part, MARK), JSON.stringify({ id: now.id })); // only a complete copy may be taken for the real folder
          if (existsSync(target)) rmdirSync(target); // only an empty folder can go this way
          await rename(part, target);
        } catch (e) {
          await tidy();
          throw e instanceof AppError ? e : new AppError("move-failed", (e as Error).message);
        }
        save({ ...now, dir: target, left: from, waste: now.waste!.filter((w) => w !== part) });
        await tidy();
      } finally {
        moving = false;
      }
    },
    tidy,
    /** Starts an empty folder, only when the old one cannot be found. */
    fresh(to: string): void {
      if (markOf(now.dir) === now.id) throw new AppError("invalid", "the folder is in place");
      const target = targetIn(to), id = randomUUID();
      if (now.past?.includes(markOf(to) ?? "")) throw new AppError("folder-known", "former profiles are here");
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, MARK), JSON.stringify({ id }));
      save({ dir: target, id, forget: [], past: [...(now.past ?? []), now.id].filter(Boolean) });
    },
    /** Goes back to a folder that was lost and replaced. The present one stays where it is. */
    back(to: string): void {
      const id = isAbsolute(to) ? markOf(to) : null;
      if (!id || !now.past?.includes(id)) throw new AppError("invalid", "not a former folder");
      save({ dir: resolve(to), id, forget: [], past: [...now.past.filter((p) => p !== id), now.id] });
    },
    /** Folders of Chrome without a profile. Those that go away by themselves are not counted. */
    async strays(known: number[]): Promise<OldFolder[]> {
      const root = dir(), skip = new Set([...known, ...now.forget]);
      const ids = (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && /^[1-9]\d{0,14}$/.test(e.name)).map((e) => Number(e.name));
      return Promise.all(ids.filter((id) => !skip.has(id)).sort((a, b) => a - b).map(async (id) => {
        const name = await readFile(join(root, String(id), "Default", "Preferences"), "utf8").then((text) => JSON.parse(text).profile?.name, () => "").catch(() => "");
        return { id, name: typeof name === "string" ? name : "", used: total(await sizes(join(root, String(id)))) };
      }));
    },
    /** Where the profiles should be, even if the disk is absent now. */
    path: () => now.dir,
    /** Removes folders of profiles deleted by a linked computer long ago. What cannot be removed now waits for the next start. */
    async forget(ids: number[]): Promise<void> {
      const all = [...new Set([...now.forget, ...ids])].filter((id) => Number.isSafeInteger(id) && id > 0);
      if (!all.length) return;
      save({ ...now, forget: all });
      for (const id of all) {
        if (moving || markOf(now.dir) !== now.id) return;
        const done = await rm(join(now.dir, String(id)), { recursive: true, force: true }).then(() => true, () => false);
        if (done) save({ ...now, forget: now.forget.filter((x) => x !== id) });
      }
    },
  };
}
export type PlaceKeeper = ReturnType<typeof openPlace>;

const total = (files: Map<string, number>) => [...files.values()].reduce((a, b) => a + b, 0);
async function sizes(root: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for await (const name of walk(root)) out.set(name, (await lstat(join(root, name)).catch(() => ({ size: 0 }))).size);
  return out;
}

/** Waits until the disk really has the files: a copy in the memory of Windows is not a copy yet. */
async function flush(files: string[]): Promise<void> {
  const next = files[Symbol.iterator]();
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (const file of next) {
      const handle = await open(file, "r+").catch(() => null); // read only files cannot be opened this way
      await handle?.sync().finally(() => handle.close());
    }
  }));
}

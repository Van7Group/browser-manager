import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AppError, type RunningProfile } from "@browser-manager/core";
import { setProfileName } from "./name.ts";
import { findRunning, type Found, type Proc, type Win } from "./processes.ts";

export interface System {
  processes(): Proc[];
  windows(): Win[];
  closeWindows(pid: number): void;
  findChrome(): string | null;
  /** `extensions`: folders to give to this Chrome. */
  start(exe: string, args: string[], extensions: string[]): void;
}
export interface Profiles {
  /** Throws when the disk is absent. */
  dir(): string;
  /** The same folder without the check. */
  path(): string;
  /** What to show and which extra arguments to pass. Throws when this profile must not be opened. */
  prepare(id: number): Promise<{ name: string; args: string[]; extensions?: string[] }>;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const STEP = 250, START_LIMIT = 20_000, WINDOW_LIMIT = 60_000, CLOSE_LIMIT = 10_000;
const ARGS = ["--no-first-run", "--no-default-browser-check", "--new-window", "--start-maximized", "--disable-background-mode", "--disk-cache-size=536870912"];

/** What is open is always read from Windows: a remembered process number may belong to somebody else tomorrow. */
export function createLauncher(system: System, profiles: Profiles) {
  const listeners = new Set<(list: RunningProfile[]) => void>();
  const busy = new Map<number, { state: "opening" | "closing"; done: Promise<void> }>();
  let found: Found[] = [];
  let told = "[]";
  let timer: NodeJS.Timeout | undefined;

  let blind = true;
  function look(): void {
    blind = true;
    try {
      found = findRunning(system.processes(), system.windows(), profiles.path());
      blind = false;
    } catch {
      // Keep the last known picture: one failed look does not mean that everything was closed.
    }
  }
  const of = (id: number) => found.find((f) => f.id === id);

  function running(): RunningProfile[] {
    const list = found.filter((f) => f.window || f.app).map((f): RunningProfile => ({ id: f.id, state: f.window ? "open" : "app" }));
    for (const [id, { state }] of busy) {
      const known = list.find((r) => r.id === id);
      if (known) known.state = state;
      else list.push({ id, state });
    }
    return list.sort((a, b) => a.id - b.id);
  }
  function tell(): void {
    const list = running(), now = JSON.stringify(list);
    if (now === told) return;
    told = now;
    for (const cb of listeners) cb(list);
  }
  const refresh = () => (look(), tell());

  async function during(id: number, state: "opening" | "closing", work: () => Promise<void>): Promise<void> {
    const done = work();
    busy.set(id, { state, done });
    tell();
    try {
      await done;
    } finally {
      busy.delete(id);
      refresh();
    }
  }

  async function start(id: number): Promise<void> {
    const dir = join(profiles.dir(), String(id));
    const { name, args, extensions = [] } = await profiles.prepare(id);
    const exe = system.findChrome();
    if (!exe) throw new AppError("chrome-missing", "Google Chrome is not installed");
    const fresh = !of(id);
    if (fresh) {
      mkdirSync(dir, { recursive: true });
      setProfileName(dir, name);
    }
    system.start(exe, [`--user-data-dir=${dir}`, ...ARGS, ...args], fresh ? extensions : []); // a Chrome that works already has them
    for (let waited = 0; waited < WINDOW_LIMIT; waited += STEP) {
      await pause(STEP);
      look();
      if (of(id)?.window) return;
      if (!of(id) && waited >= START_LIMIT) throw new AppError("chrome-failed", "Chrome did not start");
    }
    throw new AppError("chrome-failed", "Chrome shows no window");
  }

  async function finish(id: number): Promise<void> {
    const seen = of(id);
    if (!seen) return;
    system.closeWindows(seen.pid);
    for (let waited = 0; waited < CLOSE_LIMIT; waited += STEP) {
      await pause(STEP);
      look();
      const now = of(id);
      if (!now || (!now.window && !now.app)) return;
    }
    throw new AppError("chrome-asks", "Chrome is still open, it may be asking something");
  }

  const held = new Map<number, Promise<unknown>>();

  return {
    /** Chrome of this profile starts only after the work is done: its files are being read. */
    async hold<T>(id: number, work: () => Promise<T>): Promise<T> {
      const before = held.get(id), done = (async () => { await before?.catch(() => {}); return work(); })(); // two works on the same files go one after another
      held.set(id, done);
      try {
        return await done;
      } finally {
        if (held.get(id) === done) held.delete(id);
      }
    },
    async open(id: number): Promise<void> {
      const now = busy.get(id);
      if (now?.state === "opening") return now.done;
      await now?.done.catch(() => {});
      look();
      if (of(id)?.window) return tell();
      await (busy.get(id)?.done ?? during(id, "opening", async () => {
        while (held.has(id)) await held.get(id)!.catch(() => {});
        await start(id);
      }));
    },
    /** A person has asked to open this profile and waits for the one who holds it. */
    awaited: (id: number) => held.has(id) && busy.get(id)?.state === "opening",
    async close(id: number): Promise<void> {
      const now = busy.get(id);
      if (now?.state === "closing") return now.done;
      await now?.done.catch(() => {});
      look();
      await (busy.get(id)?.done ?? during(id, "closing", () => finish(id)));
    },
    running,
    refresh,
    /** Any Chrome process on this folder, also one without windows: its files are being written. */
    inUse(id?: number): boolean {
      look();
      if (blind) return true; // better to refuse than to touch files of a working Chrome
      return id === undefined ? found.length > 0 || busy.size > 0 || held.size > 0 : of(id) !== undefined || busy.has(id);
    },
    /** One look for questions about many profiles. */
    used(): (id: number) => boolean {
      look();
      return (id) => blind || of(id) !== undefined || busy.has(id);
    },
    onChange(cb: (list: RunningProfile[]) => void) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    watch(every: number) {
      refresh();
      timer = setInterval(refresh, every);
    },
    stop: () => clearInterval(timer),
  };
}
export type Launcher = ReturnType<typeof createLauncher>;

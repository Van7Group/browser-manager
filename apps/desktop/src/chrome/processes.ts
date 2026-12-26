import { resolve, sep } from "node:path";

export interface Proc { pid: number; commandLine: string }
export interface Win { pid: number; title: string }
export interface Found {
  id: number;
  pid: number;
  /** A browser window is on the screen. */
  window: boolean;
  /** An installed web app of this profile has a window. */
  app: boolean;
}

/** The rules of CommandLineToArgvW: quotes group words, a backslash matters only before a quote. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let word = "", quoted = false, started = false;
  for (let i = 0; i < line.length; i++) {
    let slashes = 0;
    while (line[i] === "\\") slashes++, i++;
    if (line[i] === '"') {
      word += "\\".repeat(slashes >> 1);
      if (slashes % 2) word += '"';
      else quoted = !quoted;
      started = true;
      continue;
    }
    if (slashes) (word += "\\".repeat(slashes)), (started = true);
    const c = line[i];
    if (c === undefined) break;
    if (!quoted && (c === " " || c === "\t")) {
      if (started) out.push(word);
      (word = ""), (started = false);
    } else (word += c), (started = true);
  }
  if (started) out.push(word);
  return out;
}

const DIR = "--user-data-dir=";
const plain = (path: string) => resolve(path).toLowerCase();

/** Which of our profiles run now. The folder must match whole: a number at its end alone may belong to somebody else. */
export function findRunning(procs: Proc[], windows: Win[], profilesDir: string): Found[] {
  const root = plain(profilesDir).replace(/[\\/]$/, "") + sep; // a whole disk already ends with it
  const found = new Map<number, Found>();
  for (const { pid, commandLine } of procs) {
    if (!commandLine.includes(DIR)) continue;
    const args = splitArgs(commandLine);
    const dir = args.find((a) => a.startsWith(DIR))?.slice(DIR.length);
    if (!dir || args.some((a) => a.startsWith("--type="))) continue;
    const path = plain(dir);
    const name = path.startsWith(root) ? path.slice(root.length) : "";
    if (!/^[1-9]\d*$/.test(name)) continue;
    const titles = windows.filter((w) => w.pid === pid).map((w) => w.title);
    const now = { id: Number(name), pid, window: titles.some(isBrowser), app: titles.some((t) => !isBrowser(t)) };
    const known = found.get(now.id);
    // A second process of one folder is a helper that passes a request on and leaves.
    if (!known || (!known.window && !known.app)) found.set(now.id, now);
  }
  return [...found.values()].sort((a, b) => a.id - b.id);
}

/** Every browser window is called "Page - Google Chrome" in all languages, an app window only by its own name. */
const isBrowser = (title: string) => /(?:^| [-–—] )Google Chrome/.test(title);

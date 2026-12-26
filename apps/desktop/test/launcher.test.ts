import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createLauncher, type System } from "../src/chrome/launcher.ts";
import { setProfileName } from "../src/chrome/name.ts";

let root: string;
let pids: Map<number, { id: number; titles: string[] }>; // what Windows shows
let starts: string[][];
let nextPid: number;
let onStart: (id: number) => void;
let onClose: (pid: number) => void;
beforeEach(() => {
  vi.useFakeTimers();
  root = mkdtempSync(join(tmpdir(), "bm-launch-"));
  pids = new Map(); starts = []; nextPid = 100;
  onStart = (id) => void setTimeout(() => show(id), 700);
  onClose = (pid) => void setTimeout(() => pids.delete(pid), 700);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});
const show = (id: number, ...titles: string[]) => {
  const same = [...pids.values()].find((p) => p.id === id);
  if (same) same.titles.push("New tab - Google Chrome");
  else pids.set(nextPid++, { id, titles: titles.length ? titles : ["New tab - Google Chrome"] });
};
const system: System = {
  processes: () => [...pids].map(([pid, p]) => ({ pid, commandLine: `chrome.exe "--user-data-dir=${join(root, String(p.id))}"` })),
  windows: () => [...pids].flatMap(([pid, p]) => p.titles.map((title) => ({ pid, title }))),
  closeWindows: (pid) => onClose(pid),
  findChrome: () => "chrome.exe",
  start: (_, args) => { starts.push(args); onStart(Number(args[0]!.split(/[\\/]/).at(-1))); },
};
const make = (over: Partial<System> = {}) => createLauncher({ ...system, ...over }, { dir: () => root, path: () => root, prepare: async (id) => ({ name: `user${id}@example.com`, args: [] }) });
const run = async <T>(p: Promise<T>, ms = 1500) => { const seen = p.catch((e) => e); await vi.advanceTimersByTimeAsync(ms); return seen; };

test("opens a profile in its own folder and says so", async () => {
  const chrome = make(), seen: unknown[] = [];
  chrome.onChange((list) => seen.push(list));
  await run(chrome.open(4));
  expect(starts).toHaveLength(1);
  expect(starts[0]![0]).toBe(`--user-data-dir=${join(root, "4")}`);
  expect(starts[0]!.join(" ")).not.toContain("remote-debugging");
  expect(seen).toEqual([[{ id: 4, state: "opening" }], [{ id: 4, state: "open" }]]);
  expect(JSON.parse(readFileSync(join(root, "4", "Default", "Preferences"), "utf8")).profile.name).toBe("user4@example.com");
});

test("pressing Open twice starts one Chrome", async () => {
  const chrome = make();
  await run(Promise.all([chrome.open(4), chrome.open(4)]));
  await run(chrome.open(4));
  expect(starts).toHaveLength(1);
});

test("a profile whose web app plays on is closed, and Open brings the browser back beside it", async () => {
  show(4, "Music");
  const chrome = make();
  chrome.refresh();
  expect(chrome.running()).toEqual([{ id: 4, state: "app" }]);
  await run(chrome.open(4));
  expect(chrome.running()).toEqual([{ id: 4, state: "open" }]);
  expect(pids.size).toBe(1);
});

test("a manager started later sees and closes what is already open", async () => {
  show(4); show(9);
  const chrome = make();
  chrome.refresh();
  expect(chrome.running().map((r) => r.id)).toEqual([4, 9]);
  await run(chrome.close(4));
  expect(chrome.running()).toEqual([{ id: 9, state: "open" }]);
});

test("when Chrome asks something instead of closing, it stays open", async () => {
  show(4);
  onClose = () => {};
  const chrome = make();
  expect(await run(chrome.close(4), 12_000)).toMatchObject({ code: "chrome-asks" });
  expect(chrome.running()).toEqual([{ id: 4, state: "open" }]);
});

test("closing what is closed is fine, and a silent background process counts as closed", async () => {
  const chrome = make();
  await run(chrome.close(4));
  pids.set(5, { id: 4, titles: [] });
  chrome.refresh();
  expect(chrome.running()).toEqual([]);
  expect(chrome.inUse(4)).toBe(true);
});

test("explains when Chrome is missing or does not start", async () => {
  expect(await run(make({ findChrome: () => null }).open(4))).toMatchObject({ code: "chrome-missing" });
  onStart = () => {};
  const chrome = make();
  expect(await run(chrome.open(4), 25_000)).toMatchObject({ code: "chrome-failed" });
  expect(chrome.running()).toEqual([]);
});

test("notices a window closed by hand", async () => {
  show(4);
  const chrome = make(), seen: unknown[] = [];
  chrome.refresh();
  chrome.onChange((list) => seen.push(list));
  chrome.watch(2000);
  pids.clear();
  await vi.advanceTimersByTimeAsync(2100);
  chrome.stop();
  expect(seen).toEqual([[]]);
});

test("one failed look at Windows does not make open profiles look closed", async () => {
  show(4);
  let broken = false;
  const chrome = make({ processes: () => { if (broken) throw new Error("busy"); return system.processes(); } });
  chrome.refresh();
  broken = true;
  chrome.refresh();
  expect(chrome.running()).toEqual([{ id: 4, state: "open" }]);
});

test("the name is added without touching other settings, and an unreadable file is left alone", () => {
  const dir = join(root, "7"), file = join(dir, "Default", "Preferences");
  mkdirSync(join(dir, "Default"), { recursive: true });
  writeFileSync(file, JSON.stringify({ a: 1, profile: { name: "old", b: 2 } }));
  setProfileName(dir, "new");
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: 1, profile: { name: "new", b: 2 } });
  writeFileSync(file, '{"half":');
  setProfileName(dir, "new");
  expect(readFileSync(file, "utf8")).toBe('{"half":');
});

test("extensions are given only to a Chrome that was really started, and no port is opened for them", async () => {
  const seen: string[][] = [];
  const watched = { ...system, start: (exe: string, args: string[], extensions: string[]) => { seen.push(extensions); system.start(exe, args, extensions); } };
  const chrome = createLauncher(watched, { dir: () => root, path: () => root, prepare: async () => ({ name: "x", args: [], extensions: ["helper"] }) });
  await run(chrome.open(4));
  [...pids.values()][0]!.titles = ["Music"];
  await run(chrome.open(4));
  expect(starts).toHaveLength(2);
  expect(seen).toEqual([["helper"], []]);
  expect(starts.flat().join(" ")).not.toContain("remote-debugging");
});

test("when Windows cannot be asked, files are treated as being in use", () => {
  const chrome = make({ processes: () => { throw new Error("busy"); } });
  expect([chrome.inUse(), chrome.inUse(4)]).toEqual([true, true]);
});

test("a Chrome that never shows a window is not reported as opened", async () => {
  onStart = (id) => void pids.set(nextPid++, { id, titles: [] });
  expect(await run(make().open(4), 62_000)).toMatchObject({ code: "chrome-failed" });
});

test("while its files are being read a profile is shown as opening, and the reader is told that a person waits", async () => {
  const chrome = make();
  let done = () => {};
  const work = chrome.hold(4, () => new Promise<void>((r) => (done = r)));
  expect(chrome.awaited(4)).toBe(false);
  const opening = chrome.open(4), again = chrome.open(4);
  await vi.advanceTimersByTimeAsync(10);
  expect(chrome.running()).toEqual([{ id: 4, state: "opening" }]);
  expect([chrome.awaited(4), chrome.awaited(5), starts.length]).toEqual([true, false, 0]);
  done();
  await work;
  await run(Promise.all([opening, again]));
  expect(starts).toHaveLength(1);
  expect(chrome.awaited(4)).toBe(false);
});

import { expect, test } from "vitest";
import { findRunning, splitArgs } from "../src/chrome/processes.ts";

const ROOT = "D:\\Мои профили\\profiles";
const chrome = (pid: number, ...args: string[]) => ({ pid, commandLine: `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" ${args.join(" ")}` });
const shown = (pid: number, title = "Mail - Google Chrome") => ({ pid, title });

test("splits a command line the way Windows does", () => {
  expect(splitArgs('"C:\\a b\\x.exe" --one="two words" "--dir=C:\\my dir" three  \\"q\\"')).toEqual(["C:\\a b\\x.exe", "--one=two words", "--dir=C:\\my dir", "three", '"q"']);
});

test.each([
  ["quotes around the argument", `"--user-data-dir=${ROOT}\\12"`],
  ["quotes around the value", `--user-data-dir="${ROOT}\\12"`],
  ["other case, slashes and an ending slash", `"--user-data-dir=${ROOT.toUpperCase().replaceAll("\\", "/")}/12/"`],
])("finds a profile: %s", (_, arg) => {
  expect(findRunning([chrome(7, arg)], [shown(7)], ROOT)).toEqual([{ id: 12, pid: 7, window: true, app: false }]);
});

test.each([
  ["a helper process", ["--type=renderer", `"--user-data-dir=${ROOT}\\12"`]],
  ["the same number in another folder", ['"--user-data-dir=D:\\other\\profiles\\12"']],
  ["a folder that only starts like ours", [`"--user-data-dir=${ROOT}2\\12"`]],
  ["a name that is not a number", [`"--user-data-dir=${ROOT}\\12x"`]],
  ["a folder deeper inside", [`"--user-data-dir=${ROOT}\\12\\Default"`]],
  ["an ordinary Chrome", []],
])("passes by %s", (_, args) => {
  expect(findRunning([chrome(7, ...args)], [shown(7)], ROOT)).toEqual([]);
});

test("tells a browser window from an installed web app and from no window at all", () => {
  const procs = [1, 2, 3].map((id) => chrome(id * 10, `"--user-data-dir=${ROOT}\\${id}"`));
  const windows = [shown(10, "Music"), shown(10), shown(20, "Music"), shown(99)];
  expect(findRunning(procs, windows, ROOT).map(({ id, window, app }) => [id, window, app])).toEqual([[1, true, true], [2, false, true], [3, false, false]]);
});

test("finds a profile when the folder is a whole disk", () => {
  const run = (root: string, line: string) => findRunning([{ pid: 5, commandLine: line }], [], root).map((f) => f.id);
  expect(run("E:\\", '"chrome.exe" "--user-data-dir=E:\\3"')).toEqual([3]);
});

test("a web app that only speaks of Google Chrome is not taken for the browser", () => {
  const at = (title: string) => findRunning([chrome(10, `"--user-data-dir=${ROOT}\\1"`)], [shown(10, title)], ROOT)[0]!.window;
  expect(["Help for Google Chrome", "My Google Chrome notes"].map(at)).toEqual([false, false]);
  expect(["Mail - Google Chrome", "Google Chrome", "Mail - Google Chrome (Incognito)", "Mail - Google Chrome – Anna"].map(at)).toEqual([true, true, true, true]);
});

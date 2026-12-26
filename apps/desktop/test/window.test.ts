import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { findChrome } from "../src/chrome/find.ts";
import { createSecretCopy } from "../src/secretCopy.ts";
import { startTexts } from "../src/startTexts.ts";
import { createReviver, readFrame, saveFrame, steady } from "../src/window.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "bm-window-"))));
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });
const screen = { x: 0, y: 0, width: 1920, height: 1040 };

test("the window comes back where it was, unless that screen is gone", () => {
  expect(readFrame(dir, [screen])).toEqual({ width: 1100, height: 750, maximized: false });
  saveFrame(dir, { x: 2000, y: 100, width: 900, height: 600 }, true);
  expect(readFrame(dir, [screen, { ...screen, x: 1920 }])).toEqual({ x: 2000, y: 100, width: 900, height: 600, maximized: true });
  expect(readFrame(dir, [screen])).toEqual({ width: 900, height: 600, maximized: true });
  saveFrame(dir, { x: 0, y: 0, width: 5000, height: 20 }, false);
  expect(readFrame(dir, [screen])).toMatchObject({ width: 1920, height: 520 });
  for (const bad of ["{", "null", '{"width":"a"}']) {
    writeFileSync(join(dir, "window.json"), bad);
    expect(readFrame(dir, [screen])).toEqual({ width: 1100, height: 750, maximized: false });
  }
});

test("a page that broke is loaded again, one that keeps breaking is told about", () => {
  let time = 0;
  const reload = vi.fn(), tell = vi.fn(), broke = createReviver({ reload, tell, now: () => time });
  broke("crashed");
  expect([reload.mock.calls.length, tell.mock.calls.length]).toEqual([1, 0]);
  time = 10_000;
  broke("oom");
  expect([reload.mock.calls.length, tell.mock.calls.length]).toEqual([1, 1]);
  time = 200_000;
  broke("crashed");
  expect(reload).toHaveBeenCalledTimes(2);
  broke("clean-exit");
  expect([reload.mock.calls.length, tell.mock.calls.length]).toEqual([2, 1]);
});

test("a failed start is explained in the language of Windows", () => {
  expect(startTexts("ru-RU").newer).toMatch(/Обновите программу/);
  expect(startTexts("uk").folder).toMatch(/Нічого не змінено/);
  expect(startTexts("ro-MD").folder).not.toBe(startTexts("en-US").folder);
  expect(startTexts("de")).toBe(startTexts("en"));
});

test("Chrome is found also where Windows says it is", () => {
  const env = { PROGRAMFILES: join(dir, "a"), LOCALAPPDATA: join(dir, "b") } as NodeJS.ProcessEnv, other = join(dir, "elsewhere", "chrome.exe");
  expect(findChrome(env, () => other)).toBe(null); // it was removed since then
  mkdirSync(join(dir, "elsewhere"));
  writeFileSync(other, "");
  expect(findChrome(env, () => other)).toBe(other);
  const usual = join(dir, "a", "Google", "Chrome", "Application");
  mkdirSync(usual, { recursive: true });
  writeFileSync(join(usual, "chrome.exe"), "");
  const ask = vi.fn(() => other);
  expect(findChrome(env, ask)).toBe(join(usual, "chrome.exe"));
  expect(ask).not.toHaveBeenCalled();
});

test("a copied password leaves the clipboard after a while, but nothing newer does", async () => {
  vi.useFakeTimers();
  let board = "";
  const copy = createSecretCopy({ write: (text) => void (board = text), read: async () => board, clear: () => void (board = "") }, 45_000);
  await copy("demo-secret");
  expect(board).toBe("demo-secret");
  await vi.advanceTimersByTimeAsync(44_000);
  expect(board).toBe("demo-secret");
  await copy("demo-second"); // counts anew
  await vi.advanceTimersByTimeAsync(44_000);
  expect(board).toBe("demo-second");
  await vi.advanceTimersByTimeAsync(2_000);
  expect(board).toBe("");
  await copy("demo-third");
  board = "copied by the person";
  await vi.advanceTimersByTimeAsync(60_000);
  expect(board).toBe("copied by the person");
});

test("a window that nobody touched does not grow because of rounding", () => {
  const asked = { x: 60, y: 40, width: 900, height: 640 }, given = { x: 60, y: 40, width: 906, height: 644 }; // a screen at 125 %
  expect(steady(asked, given, given)).toEqual(asked);
  expect(steady(asked, given, { ...given, width: 905 })).toEqual(asked);
  expect(steady(asked, given, { ...given, x: 300, width: 1200 })).toEqual({ x: 300, y: 40, width: 1200, height: 640 });
  expect(steady({ width: 1100, height: 750 }, given, given)).toEqual({ x: 60, y: 40, width: 1100, height: 750 });
});

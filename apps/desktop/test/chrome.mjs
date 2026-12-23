// Opens a real Chrome with an empty profile inside a temporary folder, closes it politely and opens it again.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome } from "../src/chrome/find.ts";
import { createLauncher } from "../src/chrome/launcher.ts";
import * as windows from "../src/chrome/win32.ts";

const dir = mkdtempSync(join(tmpdir(), "bm chrome тест ")), starts = [];
const system = {
  processes: windows.chromeProcesses, windows: windows.chromeWindows, closeWindows: windows.closeWindows, findChrome,
  start(exe, args) { starts.push(args); spawn(exe, args, { detached: true, stdio: "ignore" }).unref(); },
};
const make = () => createLauncher(system, { dir: () => dir, path: () => dir, prepare: async () => ({ name: "anna@example.com", args: ["--window-position=-3000,-3000", "about:blank"] }) });
const chrome = make();
try {
  const t = performance.now(); chrome.refresh(); console.log(`one look takes ${(performance.now() - t).toFixed(0)} ms`);
  const again = performance.now(); chrome.refresh(); console.log(`the next one ${(performance.now() - again).toFixed(0)} ms`);
  await chrome.open(12);
  assert.deepEqual(chrome.running(), [{ id: 12, state: "open" }]);
  const other = make(); // the manager was started again
  other.refresh();
  assert.deepEqual(other.running(), [{ id: 12, state: "open" }]);
  await other.close(12);
  assert.deepEqual(other.running(), []);
  for (let i = 0; i < 40 && other.inUse(12); i++) await new Promise((r) => setTimeout(r, 250));
  assert.equal(other.inUse(12), false);
  const prefs = JSON.parse(readFileSync(join(dir, "12", "Default", "Preferences"), "utf8"));
  assert.equal(prefs.profile.name, "anna@example.com");
  assert.equal(prefs.profile.exit_type, "Normal");
  await other.open(12);
  await other.close(12);
  assert.equal(starts.length, 2);
  assert(existsSync(join(dir, "12", "Default")));
  console.log("chrome ok");
} finally {
  await chrome.close(12).catch(() => {});
  await closeChrome(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

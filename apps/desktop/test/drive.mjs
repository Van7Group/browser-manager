// Drives the real program through its debugging port. Stops only what it started.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// BM_ELECTRON: another copy of the same Electron, useful when the project lives on a slow or busy disk.
// BM_EXE: a built program to check instead of the sources.
const exe = process.env.BM_EXE;
const command = exe ? [exe] : [process.env.BM_ELECTRON ?? createRequire(import.meta.url)("electron"), join(import.meta.dirname, process.env.BM_ENTRY ?? "..")];

const LIMIT = Number(process.env.BM_LIMIT) || (exe ? 120_000 : 60_000); // generous: a busy computer is slow, but a hang must still fail

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Repeats a check until it gives something. Errors and lost answers while the page is still loading are expected. */
export async function until(what, check) {
  const end = Date.now() + LIMIT / 2;
  while (Date.now() < end) {
    const value = await Promise.race([Promise.resolve().then(check).catch(() => null), pause(3000)]);
    if (value) return value;
    await pause(50);
  }
  throw new Error(`waited too long for ${what}`);
}

/** A portable exe is only a launcher, the program itself runs under another number. */
async function programPid(port) {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((done, fail) => Object.assign(ws, { onopen: done, onerror: fail }));
  const answer = new Promise((done) => (ws.onmessage = ({ data }) => done(JSON.parse(data))));
  ws.send(JSON.stringify({ id: 1, method: "SystemInfo.getProcessInfo" }));
  const { result } = await answer;
  ws.close();
  return result.processInfo.find((p) => p.type === "browser").id;
}

/** `work` may return true when it has closed the window itself. */
export async function run(dir, work) {
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const portFile = join(dir, "DevToolsActivePort");
  rmSync(portFile, { force: true });
  const child = spawn(command[0], [...command.slice(1), "--remote-debugging-port=0"], { env: { ...env, BM_DATA_DIR: dir, BM_HIDDEN: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  const exited = new Promise((done) => child.on("exit", done));
  let log = "", browser = null, port = 0;
  child.stderr.on("data", (d) => (log += d));
  const timer = setTimeout(() => child.kill(), LIMIT);
  try {
    port = await until("the program", () => (child.exitCode === null ? Number(readFileSync(portFile, "utf8").split("\n")[0]) : -1));
    assert(port > 0, `exited early (${child.exitCode}): ${log}`);
    const page = await until("the window", async () => child.exitCode !== null ? { webSocketDebuggerUrl: null } : (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.url.startsWith("app://ui")));
    assert(page.webSocketDebuggerUrl, `exited early (${child.exitCode}): ${log}`);
    const ws = (browser = await until("a connection", () => new Promise((done, fail) => {
      const socket = new WebSocket(page.webSocketDebuggerUrl);
      socket.onopen = () => done(socket);
      socket.onerror = fail;
    })));
    let id = 0;
    const waiting = new Map();
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
    const send = async (method, params = {}) => {
      const n = ++id;
      const answer = Promise.race([new Promise((done) => waiting.set(n, done)), exited.then((code) => { throw new Error(`exited (${code}) during ${method}\n${log}`); })]);
      ws.send(JSON.stringify({ id: n, method, params }));
      const { result, error } = await answer;
      if (error || result.exceptionDetails) throw new Error(JSON.stringify(error ?? result.exceptionDetails));
      return result;
    };
    const evaluate = async (expression) => (await send("Runtime.evaluate", { expression: `(async () => ${expression})()`, awaitPromise: true, returnByValue: true })).result.value;
    await until("the page", () => evaluate("document.readyState === 'complete' && !!window.bm"));
    if (!(await work(evaluate, send, () => programPid(port)))) await evaluate("void setTimeout(() => bm.window.close(), 50)");
    assert.equal(await exited, 0, `did not close cleanly: ${log}`);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) {
      try { browser?.send(JSON.stringify({ id: 0, method: "Browser.close" })); } catch {}
      await Promise.race([exited, pause(3000)]);
      child.kill();
      await exited;
    }
  }
}

/** After a check, also a failed one: closes every Chrome whose folder is inside `dir`, and nothing else. */
export async function closeChrome(dir) {
  const { chromeProcesses } = await import("../src/chrome/win32.ts");
  const inside = (line) => line.toLowerCase().includes(`--user-data-dir=${dir}\\`.toLowerCase()) || line.toLowerCase().includes(`--user-data-dir="${dir}\\`.toLowerCase());
  for (const { pid } of chromeProcesses().filter((p) => inside(p.commandLine))) try { process.kill(pid); } catch {} // it may be gone already
  await pause(500);
}

// The window comes back after its page has fallen and where it was left. The data is copied, a folder without a profile goes to the recycle bin.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "@browser-manager/core";
import { run, until } from "./drive.mjs";

const top = mkdtempSync(join(tmpdir(), "bm-storage-")), dir = join(top, "data"), copy = join(top, "copy.db");
mkdirSync(dir);
process.env.BM_SAVE = copy;
const FRAME = { x: 60, y: 40, width: 900, height: 640, maximized: false };

/** The connection of a fallen page is of no use, so the new page is asked through its own. */
async function askAgain(expression) {
  const port = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.url.startsWith("app://ui"));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => Object.assign(ws, { onopen: done, onerror: fail }));
  const answer = new Promise((done) => (ws.onmessage = ({ data }) => done(JSON.parse(data))));
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async () => ${expression})()`, awaitPromise: true, returnByValue: true } }));
  const { result } = await answer;
  ws.close();
  return result.result.value;
}

try {
  writeFileSync(join(dir, "window.json"), JSON.stringify(FRAME));
  await run(dir, async (evaluate) => {
    const [width, height] = await evaluate("[outerWidth, outerHeight]"); // with invisible edges and rounding
    assert(Math.abs(width - FRAME.width) < 40 && Math.abs(height - FRAME.height) < 40, `${width} x ${height}`);
    await evaluate("bm.api.createProfile({ workspaceId: 1, email: 'anna@example.com', note: 'kept' })");
    await evaluate("bm.api.saveCred({ profileId: 1, categoryId: null, label: 'Main', fields: [{ name: 'Password', value: 'demo-secret', secret: true }] })");
    assert.equal(await evaluate("bm.desktop.saveCopy()"), true);
    mkdirSync(join(dir, "profiles", "1"), { recursive: true });
    mkdirSync(join(dir, "profiles", "7"));
    writeFileSync(join(dir, "profiles", "7", "demo.txt"), "demo");
    assert.deepEqual(await evaluate("bm.desktop.oldFolders()"), [{ id: 7, name: "", used: 4 }]);
    assert.equal(await evaluate("bm.desktop.trashFolder(1).catch((e) => e.code)"), "invalid");
    await evaluate("bm.desktop.trashFolder(7)");
    assert.equal(existsSync(join(dir, "profiles", "7")), false);
    assert.equal(existsSync(join(dir, "profiles", "1")), true);
  });
  assert(!readFileSync(copy).includes("demo-secret"), "passwords in the copy must be encrypted");
  const store = openStore(copy);
  assert.equal(store.db.prepare("SELECT note FROM profiles").get().note, "kept");
  store.close();

  // The copy in place of the lost data, as the guide says.
  for (const end of ["", "-wal", "-shm"]) rmSync(join(dir, `data.db${end}`), { force: true });
  writeFileSync(join(dir, "data.db"), readFileSync(copy));
  await run(dir, async (evaluate, send) => {
    assert.equal(await evaluate("(await bm.api.creds(1))[0].fields[0].value"), "demo-secret");
    await evaluate("void (window.before = 1)");
    send("Page.crash").catch(() => {});
    await until("the page after its fall", () => askAgain("window.before === undefined && !!document.querySelector('.list .row')"));
    await askAgain("void setTimeout(() => bm.window.close(), 50)");
    return true;
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "window.json"), "utf8")), FRAME, "the window must not grow from start to start");
  console.log("storage ok");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
}
rmSync(top, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });

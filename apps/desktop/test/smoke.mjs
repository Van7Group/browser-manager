// Starts the real program several times with an empty temporary data folder and no visible window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, until } from "./drive.mjs";

/** The same message that Alt F4 and the taskbar send. Without /F nothing is killed. */
const closeAsWindowsDoes = (pid) => execFileSync("taskkill", ["/PID", String(pid)], { stdio: "pipe" });

const dir = mkdtempSync(join(tmpdir(), "bm-smoke-"));
try {
  await run(dir, async (evaluate) => {
    assert.deepEqual(await evaluate("[typeof require, typeof process, bm.platform]"), ["undefined", "undefined", "desktop"]);
    const p = await evaluate(`{
      const seen = []; const stop = bm.api.onChange((s) => seen.push(s));
      const p = await bm.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
      await bm.api.saveCred({ profileId: p.id, categoryId: null, label: "Main", fields: [{ name: "Password", value: "demo-secret", secret: true }] });
      await new Promise((r) => setTimeout(r, 100)); stop();
      return { id: p.id, seen };
    }`);
    assert.deepEqual(p, { id: 1, seen: ["profiles", "creds"] });
    assert.equal(await evaluate("bm.api.profile(99).then(() => 'none', (e) => e.code)"), "not-found");
    assert.equal(await evaluate("fetch('https://example.com/').then(() => 'open', () => 'blocked')"), "blocked");
    assert.equal(await evaluate("window.open('https://example.com/') === null"), true);
    assert.equal(await evaluate("{ const s = document.createElement('script'); s.textContent = 'window.injected = 1'; document.body.append(s); return window.injected === undefined; }"), true);
  });
  await run(dir, async (evaluate, send, pid) => {
    assert.equal(await evaluate("(await bm.api.profiles(1))[0].email"), "anna@example.com");
    assert.equal(await evaluate("(await bm.api.creds(1))[0].fields[0].value"), "demo-secret");
    // The interface itself: type a note in its line and close the window at once, as with Alt F4.
    await until("the list", () => evaluate("!!document.querySelector('.list .row')"));
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.titlebar-strip')).display"), "flex");
    assert.equal(await evaluate("document.fonts.load('14px Inter').then((f) => f.length)"), 1);
    await evaluate("document.querySelector('.list .row .note').click()");
    await until("the field", () => evaluate("document.activeElement?.className === 'note-edit'"));
    await send("Input.insertText", { text: "typed before closing" });
    assert.equal(await evaluate("document.activeElement.value"), "typed before closing");
    closeAsWindowsDoes(await pid());
    return true;
  });
  await run(dir, async (evaluate) => {
    assert.equal(await evaluate("(await bm.api.profile(1)).note"), "typed before closing");
  });
  const keyFile = join(dir, "passwords.key");
  assert(existsSync(keyFile));
  writeFileSync(keyFile, "damaged");
  await run(dir, async (evaluate) => {
    assert.equal(await evaluate("(await bm.api.profiles(1)).length"), 1);
    assert.equal(await evaluate("bm.api.creds(1).then(() => 'open', (e) => e.code)"), "secrets-locked");
  });
  assert.equal(readFileSync(keyFile, "utf8"), "damaged");
  // The computer goes off right after the very first password was saved.
  const other = join(dir, "other");
  mkdirSync(other);
  await assert.rejects(run(other, async (evaluate, _, pid) => {
    await evaluate("bm.api.createProfile({ workspaceId: 1, email: 'bob@example.com' })");
    await evaluate(`bm.api.saveCred({ profileId: 1, categoryId: null, label: "Main", fields: [{ name: "Password", value: "demo-first", secret: true }] })`);
    execFileSync("taskkill", ["/F", "/T", "/PID", String(await pid())], { stdio: "pipe" });
    return true;
  }), /did not close cleanly/);
  await run(other, async (evaluate) => {
    assert.equal(await evaluate("bm.api.creds(1).then((c) => c[0].fields[0].value, (e) => e.code)"), "demo-first");
  });
  console.log("smoke ok");
} catch (e) {
  console.error(e); // before the cleaning, which may fail too
  process.exitCode = 1;
}
rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });

// The whole path with a real Chrome: the button in the window, a restart of the program while Chrome works, the clock, moving the folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeChrome, pause, run, until } from "./drive.mjs";

const dir = mkdtempSync(join(tmpdir(), "bm-profiles-")), other = join(dir, "other disk");
mkdirSync(other);
Object.assign(process.env, { BM_CHROME_ARGS: "--window-position=-3000,-3000|about:blank", BM_PICK: other, BM_TRAY: "1" });
const state = "(await bm.desktop.running()).map((r) => r.state).join()";
const button = (text) => `[...document.querySelectorAll('.row .btn')].find((b) => b.textContent === '${text}')`;
try {
  await run(dir, async (evaluate, send) => {
    await evaluate("bm.api.updateSettings({ lang: 'ru', trayTold: true })");
    await evaluate("bm.api.createProfile({ workspaceId: 1, email: 'anna@example.com' })");
    await send("Page.reload");
    await pause(500);
    await until("the button", () => evaluate(`!!${button("Открыть")}`));
    await evaluate(`void ${button("Открыть")}.click()`);
    await until("Chrome", async () => (await evaluate(state)) === "open");
    await until("the green dot", () => evaluate("!!document.querySelector('.row .ava.live')"));
    assert.equal(await evaluate("bm.api.remove('profile', 1).catch((e) => e.code)"), "profile-open");
    assert.equal(await evaluate("bm.desktop.movePlace().catch((e) => e.code)"), "profile-open");
    assert.equal(await evaluate("bm.desktop.autostart()"), null);
    // The cross hides the window to the clock, the program goes on.
    await evaluate("bm.window.close()");
    await pause(700);
    assert.equal(await evaluate("document.visibilityState"), "hidden");
    await evaluate("bm.api.updateSettings({ tray: false })");
  });
  await run(dir, async (evaluate) => {
    await until("Chrome from before", async () => (await evaluate(state)) === "open");
    await until("the button", () => evaluate(`!!${button("Закрыть")}`));
    await evaluate(`void ${button("Закрыть")}.click()`);
    await until("closing", async () => (await evaluate(state)) === "");
    await until("the move", async () => {
      // A slow move outlives one round of waiting, so its answer may be lost: only the folder itself is asked.
      if ((await evaluate("bm.desktop.place()")).dir === other) return true;
      await evaluate("bm.desktop.movePlace().then(() => 0, () => 0)");
      return false;
    }); // the last process of Chrome ends a little later
    assert.deepEqual((await evaluate("bm.desktop.place()")).dir, other);
    assert(readdirSync(other).includes("1") && !existsSync(join(dir, "profiles")));
    await evaluate("bm.desktop.openProfile(1)");
    assert.equal(await evaluate(state), "open");
    await evaluate("bm.desktop.closeProfile(1)");
    await until("the end of Chrome", () => evaluate("bm.api.remove('profile', 1).then(() => 1, () => 0)"));
  });
  console.log("profiles ok");
} finally {
  await closeChrome(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
}

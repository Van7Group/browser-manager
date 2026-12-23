// Two real programs with separate data: they join by a code, and a sign-in made in a real Chrome moves from one to the other.
// BM_SHOTS: a folder for pictures of the screens.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.env.BM_SHOTS) process.env.BM_ENTRY = "offscreen.mjs"; // a hidden window is not drawn
process.env.BM_LIMIT ??= "150000"; // two programs start side by side
const { closeChrome, run, until, pause } = await import("./drive.mjs");

const t0 = Date.now(), step = (name) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}`);
const seen = [];
const web = createServer((req, res) => {
  if (req.url === "/") seen.push(req.headers.cookie ?? "");
  res.writeHead(200, { "content-type": "text/html", ...(req.headers.cookie ? {} : { "set-cookie": "session=bob-was-here; Max-Age=99999" }) }).end("<title>Demo</title>");
});
await new Promise((done) => web.listen(0, "127.0.0.1", done));
const free = createTcp();
await new Promise((done) => free.listen(0, done));
const port = free.address().port;
await new Promise((done) => free.close(done));
const top = mkdtempSync(join(tmpdir(), "bm-pair-")), dirs = ["desk", "laptop"].map((n) => join(top, n));
dirs.forEach((d) => mkdirSync(d));
Object.assign(process.env, { BM_CHROME_ARGS: `--window-position=-3000,-3000|http://127.0.0.1:${web.address().port}/`, BM_LINK_PORT: String(port) });
const visit = async (evaluate, id, times) => {
  await evaluate(`bm.desktop.openProfile(${id})`);
  await until("the visit", () => seen.length >= times);
  await evaluate(`bm.desktop.closeProfile(${id})`);
};
const shots = process.env.BM_SHOTS;
const picture = async (send, name) => {
  if (!shots) return;
  await pause(400);
  writeFileSync(join(shots, `${name}.png`), Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
};
const click = (evaluate, text) => until(text, () => evaluate(`(() => { const b = [...document.querySelectorAll("button")].filter((x) => x.textContent.trim() === ${JSON.stringify(text)} || x.getAttribute("aria-label") === ${JSON.stringify(text)}).at(-1); b?.click(); return !!b; })()`)).catch(async (e) => {
  console.log("on the screen:", await evaluate("({ text: document.body.innerText.slice(-700), lock: await bm.desktop.lockState(), link: await bm.desktop.link().catch((e) => e), settings: await bm.api.settings().catch((e) => e) })"));
  throw e;
});
try {
  await run(dirs[0], (a, sendA) => run(dirs[1], async (b, sendB) => {
    step("both programs are open");
    for (const e of [a, b]) {
      await e("bm.api.updateSettings({ lang: 'ru', mode: 'light' })");
    }
    for (const s of [sendA, sendB]) await s("Page.reload");
    await pause(1000);
    step("both are ready");
    await b("bm.api.createProfile({ workspaceId: 1, email: 'bob@example.com', note: 'from the laptop' })");
    await b("bm.api.saveCred({ profileId: 1, categoryId: null, label: 'Main', fields: [{ name: 'Password', value: 'demo-secret', secret: true }] })");
    await visit(b, 1, 1);
    step("the profile was visited");
    for (const e of [a, b]) { await click(e, "Настройки"); await click(e, "Устройства"); }
    await click(a, "Добавить компьютер");
    const { code } = await until("a code", () => a("(await bm.desktop.link()).code"));
    step("the code is shown");
    await picture(sendA, "code");
    assert.equal(await b(`bm.desktop.linkJoin('127.0.0.1:${port}', 'AAAAAAAA').catch((e) => e.code)`), "code-wrong");
    step("a wrong code is refused");
    await click(b, "Подключиться по коду");
    await b(`void (window.joined = bm.desktop.linkJoin('127.0.0.1:${port}', '${code}').then(() => 'yes', (e) => e.code))`);
    const asking = await until("the question", () => a("(await bm.desktop.link()).asking"));
    assert.deepEqual((await b("(await bm.desktop.link()).waiting")).words, asking.words);
    step("the question is asked");
    await picture(sendA, "asks");
    await click(a, "Слова совпадают, подключить");
    assert.equal(await until("the agreement", () => b("window.joined")), "yes");
    step("joined");
    await until("the files", () => b("(await bm.desktop.link()).pending === 0"));
    step("the files are sent");
    const w = (await a("bm.api.workspaces()")).find((x) => x.home !== null), [bob] = await a(`bm.api.profiles(${w.id})`);
    assert.equal(bob.note, "from the laptop");
    assert.equal((await a(`bm.api.creds(${bob.id})`))[0].fields[0].value, "demo-secret");
    await picture(sendA, "linked");
    await a(`bm.api.updateSettings({ workspace: ${w.id} })`);
    await sendA("Page.reload");
    await until("the bar", () => a("!!document.querySelector('.elsewhere-bar')")).catch(async (e) => {
      console.log("on the screen:", await a("({ state: document.readyState, text: document.body.innerText.slice(0, 600), settings: await bm.api.settings(), all: await bm.api.workspaces() })"));
      throw e;
    });
    await picture(sendA, "elsewhere");
    assert.equal(await a(`bm.desktop.openProfile(${bob.id}).catch((e) => e.code)`), "other-home");
    step("a foreign profile stays closed");
    await until("the move", () => a(`bm.desktop.takeWorkspace(${w.id}).then(() => true)`));
    step("the home is moved");
    assert.equal(await b("bm.desktop.openProfile(1).then(() => 'opened', (e) => e.code)"), "other-home");
    await visit(a, bob.id, 2);
    step("the sign-in was seen");
    assert.deepEqual(seen.slice(0, 2), ["", "session=bob-was-here"]);
    console.log("link ok");
  }));
} finally {
  web.close();
  await closeChrome(top);
  rmSync(top, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
}

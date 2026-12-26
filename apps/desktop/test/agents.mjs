// An agent works in a real Chrome through MCP, with a page served from this computer.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeChrome, run, until } from "./drive.mjs";

const PAGE = `<!doctype html><title>Demo page</title><h1>Hello agent</h1>
<form onsubmit="document.title = 'Sent ' + this.city.value; return false"><input name="city" placeholder="City"><input name="pass" type="password" value="hidden-value" aria-label="Pass"><button>Send</button></form>`;
const web = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(PAGE));
await new Promise((done) => web.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${web.address().port}/`;
const dir = mkdtempSync(join(tmpdir(), "bm-agents-"));
const blocker = existsSync(join(import.meta.dirname, "../adblock/manifest.json")) && !process.env.BM_NO_BLOCKER;
// The list of extensions can only be read through a port, so with the blocker this check opens one itself.
process.env.BM_CHROME_ARGS = `--window-position=-3000,-3000|${blocker ? "--remote-debugging-port=0|" : ""}about:blank`;
try {
  await run(dir, async (evaluate) => {
    await evaluate("bm.api.createProfile({ workspaceId: 1, email: 'anna@example.com' })");
    if (blocker) await evaluate("bm.desktop.setAdblock(true)");
    const { on, port } = await evaluate("bm.desktop.setAgents({ on: true })");
    assert(on && port);
    const { url: mcp, headers } = JSON.parse(await evaluate("bm.desktop.agentSetup()")).mcpServers["browser-manager"];
    let session = {}, n = 0;
    const send = async (method, params) => {
      const r = await fetch(mcp, { method: "POST", headers: { ...headers, ...session, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
      if (r.headers.has("mcp-session-id")) session = { "mcp-session-id": r.headers.get("mcp-session-id") };
      return (await r.json()).result;
    };
    const use = async (name, args = {}) => {
      const { content, isError } = await send("tools/call", { name, arguments: { id: 1, ...args } });
      if (isError) throw new Error(`${name}: ${content[0].text}`);
      return { ...JSON.parse(content[0].text), picture: content[1] };
    };
    await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal((await use("profile_open")).open, true);
    await until("the extension", async () => (await use("profile_open")).connected); // a busy disk makes Chrome slow
    const { tab } = await use("tabs_open", { url });
    const page = await until("the page", async () => { const s = await use("page_snapshot", { tab }); return s.elements.length === 3 && s; });
    assert(!JSON.stringify(page).includes("hidden-value"));
    const ref = (text) => page.elements.find((e) => e.text === text).ref;
    await use("page_fill", { ref: ref("City"), text: "Odesa" });
    await use("page_click", { ref: ref("Send") });
    const { title, text } = await use("profile_page_text", { tab });
    assert.equal(title, "Sent Odesa");
    assert.match(text, /Hello agent/);
    const { picture } = await use("page_screenshot", { tab });
    assert.equal(picture.mimeType, "image/jpeg");
    assert(Buffer.from(picture.data, "base64").length > 2000);
    assert.equal(existsSync(join(dir, "profiles/1/DevToolsActivePort")), blocker, "Chrome must have no port of its own");
    if (blocker) {
      const [debug, path] = readFileSync(join(dir, "profiles/1/DevToolsActivePort"), "utf8").split("\n");
      const ws = new WebSocket(`ws://127.0.0.1:${debug}${path}`);
      await new Promise((done, fail) => Object.assign(ws, { onopen: done, onerror: fail }));
      let answered = () => {};
      ws.onmessage = ({ data }) => answered(JSON.parse(data));
      const names = () => new Promise((done) => {
        answered = ({ result }) => done(result.extensions.map((e) => e.name).sort().join());
        ws.send(JSON.stringify({ id: 1, method: "Extensions.getExtensions" }));
      });
      await until("both extensions", async () => (await names()) === "Browser Manager Agent,uBlock Origin Lite");
      ws.close();
    }
    await use("profile_close");
    await until("the end of Chrome", () => evaluate("bm.api.remove('profile', 1).then(() => 1, () => 0)"));
    await evaluate("bm.desktop.setAgents({ on: false })");
    await assert.rejects(fetch(mcp));
    await evaluate("bm.api.updateSettings({ tray: false })");
  });
  console.log("agents ok", blocker ? "with the ad blocker" : "without the ad blocker");
} catch (e) {
  console.error(e); // before the cleaning, which may fail too
  process.exitCode = 1;
} finally {
  web.close();
  await closeChrome(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
}

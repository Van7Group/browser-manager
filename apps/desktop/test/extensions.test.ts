import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createLocalApi, openStore, type Api } from "@browser-manager/core";
import { createAgents } from "../src/agents/agents.ts";
import { profileOf } from "../src/agents/keys.ts";
import { createExtras } from "../src/chrome/extensions.ts";

let dir: string, api: Api;
const safe = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s).reverse(), decryptString: (b: Buffer) => Buffer.from(b).reverse().toString() };
const desktop = { openProfile: async () => {}, closeProfile: async () => {}, running: async () => [] };
const make = (ports?: number[]) => createAgents({ api, desktop, dir, safe, ports });
let agents: ReturnType<typeof make>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bm-ext-"));
  api = createLocalApi(openStore(":memory:"), null);
  agents = make([0]);
});
afterEach(async () => {
  await agents.stop();
  rmSync(dir, { recursive: true, force: true });
});

test("agents are off until the person switches them on", async () => {
  await agents.start();
  expect(agents.state()).toEqual({ on: false, port: null, error: null, extension: true, api: false, kept: [] });
  const state = await agents.set({ on: true });
  expect(state).toMatchObject({ on: true, error: null, port: expect.any(Number) });
  const ask = (key: string) => fetch(`http://127.0.0.1:${state.port}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }).then((r) => r.status);
  const old = agents.key();
  expect(await ask(old)).toBe(200);
  const next = agents.newKey();
  expect([await ask(old), await ask(next)]).toEqual([401, 200]);
  expect(readFileSync(join(dir, "agents.key"), "utf8")).not.toContain(next);
  expect(JSON.parse(agents.setup()).mcpServers["browser-manager"]).toEqual({ type: "http", url: `http://127.0.0.1:${state.port}/mcp`, headers: { Authorization: `Bearer ${next}` } });
  await agents.set({ on: false });
  await expect(ask(next)).rejects.toThrow();
});

test("a taken port is skipped when switching on, and reported when it was already chosen", async () => {
  const first = await agents.set({ on: true });
  const other = make([first.port!, 0]);
  expect((await other.set({ on: true })).port).not.toBe(first.port);
  await other.stop();
  await api.updateSettings({ agentsPort: first.port! });
  const late = make([first.port!]);
  await late.start();
  expect(late.state()).toMatchObject({ on: true, port: null, error: "port-busy" });
  await late.stop();
});

test("every profile gets its own copy of the extension with a token for itself", async () => {
  const source = join(import.meta.dirname, "../extension"), blocker = join(dir, "blocker");
  mkdirSync(join(blocker, "js"), { recursive: true });
  writeFileSync(join(blocker, "manifest.json"), '{"version":"2.0"}');
  writeFileSync(join(blocker, "js/a.js"), "1");
  const extras = createExtras({ dir, agentSource: source, blockerSource: blocker });
  const { port } = await agents.set({ on: true });
  const one = extras.agent(1, port!, agents.token(1)), two = extras.agent(2, port!, agents.token(2));
  const config = readFileSync(join(one, "config.js"), "utf8");
  expect(config).toContain(`PORT = ${port};`);
  expect(config).not.toContain(agents.key());
  expect(readFileSync(join(two, "config.js"), "utf8")).not.toBe(config);
  expect(profileOf(agents.secret(), /TOKEN = "(.+)"/.exec(config)![1]!)).toBe(1);
  expect(existsSync(join(one, "worker.js"))).toBe(true);
  // The copy survives the end of the program: a portable one is unpacked into a folder that disappears.
  const copy = extras.blocker()!;
  expect(copy.startsWith(dir) && existsSync(join(copy, "js/a.js"))).toBe(true);
  expect(extras.blocker()).toBe(copy);
  expect(createExtras({ dir, agentSource: source, blockerSource: join(dir, "absent") }).blocker()).toBe(null);
});

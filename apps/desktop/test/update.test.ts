import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createUpdates, isNewer } from "../src/update.ts";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const PUBLIC = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const setup = randomBytes(5000), sha256 = createHash("sha256").update(setup).digest("hex");
let dir: string, served: Record<string, Buffer | undefined>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bm-update-"));
  publish({});
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function publish(over: object, key = privateKey) {
  const text = Buffer.from(JSON.stringify({ v: 1, version: "0.2.0", notes: "New things", file: "BrowserManager-Setup-0.2.0.exe", size: setup.length, sha256, ...over }));
  served = { "latest.json": text, "latest.json.sig": Buffer.from(sign(null, text, key).toString("base64")), "BrowserManager-Setup-0.2.0.exe": setup };
}
const get = vi.fn(async (url: string | URL | Request) => {
  const body = served[String(url).split("/").at(-1)!];
  return new Response(body ? new Uint8Array(body) : null, { status: body ? 200 : 404 });
}) as unknown as typeof fetch;
const run = vi.fn();
const make = (over = {}) => createUpdates({ dir, version: "0.1.0", config: { repository: "someone/browser-manager", publicKey: PUBLIC }, installed: true, get, run, ...over });

test("offers a newer version and starts exactly the signed installer", async () => {
  const updates = make();
  expect(await updates.check()).toMatchObject({ configured: true, version: "0.1.0", latest: { version: "0.2.0", notes: "New things" }, installed: true });
  await updates.install();
  const [file] = run.mock.calls.at(-1)!;
  expect(readFileSync(file).equals(setup)).toBe(true);
});

test.each([
  ["another key", () => publish({}, generateKeyPairSync("ed25519").privateKey)],
  ["a changed description", () => void (served["latest.json"] = Buffer.from(served["latest.json"]!.toString().replace("0.2.0", "0.3.0")))],
  ["a name that leaves the folder", () => publish({ file: "..\\evil.exe" })],
  ["another kind of file", () => publish({ file: "evil.bat" })],
])("refuses %s", async (_, spoil) => {
  spoil();
  await expect(make().check()).rejects.toMatchObject({ code: "update-bad" });
});

test.each([["changed", Buffer.concat([setup.subarray(1), Buffer.from("x")])], ["cut", setup.subarray(0, 100)], ["endless", Buffer.concat([setup, setup])]])("does not start a %s installer and does not keep it", async (_, data) => {
  run.mockClear();
  const updates = make();
  await updates.check();
  served["BrowserManager-Setup-0.2.0.exe"] = data;
  await expect(updates.install()).rejects.toMatchObject({ code: "update-bad" });
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(join(dir, "update")) ? readdirSync(join(dir, "update")) : []).toEqual([]);
});

test("never goes back to an older version", async () => {
  publish({ version: "0.1.0" });
  expect((await make().check()).latest).toBe(null);
  expect([isNewer("0.10.0", "0.9.9"), isNewer("1.0.0", "1.0.0"), isNewer("0.9.0", "1.0.0"), isNewer("1.0.0-beta", "0.1.0")]).toEqual([true, false, false, false]);
});

test("without a repository the network is not touched", async () => {
  vi.mocked(get).mockClear();
  const updates = make({ config: { repository: null, publicKey: null } });
  expect(await updates.check()).toMatchObject({ configured: false, latest: null });
  expect(get).not.toHaveBeenCalled();
});

test("no internet is told apart from a bad file", async () => {
  await expect(make({ get: async () => { throw new TypeError("fetch failed"); } }).check()).rejects.toMatchObject({ code: "offline" });
});

const drip = (parts: number, pause: number, stop = false) => (async (url: string | URL | Request) => {
  if (!String(url).endsWith(".exe")) return get(url);
  const size = Math.ceil(setup.length / parts);
  return new Response(new ReadableStream({ async start(c) {
    for (let i = 0; i < parts; i++) {
      if (stop && i) return;
      await new Promise((r) => setTimeout(r, pause));
      try { c.enqueue(new Uint8Array(setup.subarray(i * size, (i + 1) * size))); } catch { return; }
    }
    c.close();
  } }));
}) as typeof fetch;
test("a slow download goes on as long as something comes, and tells how much is here", async () => {
  run.mockClear();
  const updates = make({ get: drip(10, 40), silence: 200 }), seen = new Set<number | null>();
  await updates.check();
  expect(updates.state().progress).toBe(null);
  const timer = setInterval(() => seen.add(updates.state().progress), 10);
  await updates.install();
  clearInterval(timer);
  expect(run).toHaveBeenCalledTimes(1);
  expect([...seen].filter((n) => n! > 0 && n! < 100).length).toBeGreaterThan(3);
  expect(updates.state().progress).toBe(null);
});

test("a download that fell silent ends", async () => {
  const updates = make({ get: drip(10, 5, true), silence: 100 });
  await updates.check();
  await expect(updates.install()).rejects.toMatchObject({ code: "offline" });
}, 3000);

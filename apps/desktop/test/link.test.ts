import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { createServer as silent, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createLocalApi, createShare, openStore, type Store } from "@browser-manager/core";
import { createLink, type Link, type LinkDeps } from "../src/link/link.ts";
import { isPrivate } from "../src/link/net.ts";

let top: string;
const pcs: { link: Link; store: Store }[] = [];
beforeEach(() => void (top = mkdtempSync(join(tmpdir(), "bm-link-"))));
afterEach(async () => {
  for (const pc of pcs.splice(0)) { await pc.link.stop(); pc.store.close(); }
  rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
const no = (code: string) => expect.objectContaining({ code });
const put = (file: string, data: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); };
const until = async (check: () => unknown) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error("waited too long"); };

type Pc = ReturnType<typeof computer>;
function computer(name: string, change: Partial<LinkDeps> = {}) {
  const dir = join(top, name), place = join(dir, "profiles");
  mkdirSync(place, { recursive: true });
  const store = openStore(join(dir, "data.db")), used = new Set<number>(), box = { key: randomBytes(32) as Buffer | null, time: 0, looks: 0, gone: [] as number[] };
  store.db.exec("PRAGMA synchronous = OFF");
  const deps: LinkDeps = {
    dir, name, key: () => box.key, share: createShare(store, () => box.key, () => link.id()), place: () => place, port: 0,
    dpapi: { protect: (b) => Buffer.concat([Buffer.from(name), b]), unprotect: (b) => { if (b.subarray(0, name.length).toString() !== name) throw new Error("foreign"); return b.subarray(name.length); } },
    used: () => { box.looks++; return (id) => used.has(id); }, hold: async (_, work) => work(), changed() {}, gone: (ids) => void box.gone.push(...ids), patience: 400, now: () => Date.now() + box.time, ...change,
  };
  const link: Link = createLink(deps), api = createLocalApi(store, () => box.key);
  const pc = { name, dir, place, store, used, box, deps, link, api };
  pcs.push(pc);
  return pc;
}
const KEY = "k".repeat(32);
/** The folder of a closed profile, as Chrome leaves it. */
function chrome(pc: Pc, id: number, cookies: string) {
  const root = join(pc.place, String(id));
  put(join(root, "Local State"), JSON.stringify({ os_crypt: { encrypted_key: Buffer.concat([Buffer.from("DPAPI"), pc.deps.dpapi.protect(Buffer.from(KEY))]).toString("base64") }, machine: pc.name }));
  put(join(root, "Default/Network/Cookies"), cookies);
  put(join(root, "Default/Preferences"), "{}");
  put(join(root, "Default/Cache/data_1"), "x".repeat(1000));
}
const cookies = (pc: Pc, id: number) => readFileSync(join(pc.place, String(id), "Default/Network/Cookies"), "utf8");
async function connect(host: Pc, guest: Pc) {
  const { code, port } = await host.link.showCode(), joined = guest.link.join(`127.0.0.1:${port}`, code!.code, 20);
  joined.catch(() => {});
  await until(() => host.link.state().asking && guest.link.state().waiting);
  expect(guest.link.state().waiting!.words).toEqual(host.link.state().asking!.words);
  await host.link.allow(true);
  await joined;
  await guest.link.sync();
}
/** The one who takes waits, the others exchange as they always do. */
async function take(pc: { link: Link }, id: number, ...others: { link: Link }[]) {
  let done = false;
  const taking = pc.link.takeWorkspace(id).finally(() => (done = true));
  taking.catch(() => {});
  while (!done) { for (const o of others) await o.link.sync(); await new Promise((r) => setTimeout(r, 20)); }
  await taking;
}
/** What the program does before Chrome starts. */
async function open(pc: { link: Link }, id: number) { await pc.link.beforeOpen(id); pc.link.starting(id); }
const theirsNamed = async (pc: Pc, name: string) => (await pc.api.workspaces()).filter((w) => w.home !== null && w.name === name).at(-1)!;
const theirs = async (pc: Pc) => (await pc.api.workspaces()).find((w) => w.home !== null)!;

test("two computers join by a code and see each other's profiles", async () => {
  const a = computer("desk"), b = computer("laptop");
  await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  await connect(a, b);
  expect(a.link.state()).toMatchObject({ role: "host", devices: [{ name: "laptop", online: true }], code: null, asking: null });
  expect(b.link.state()).toMatchObject({ role: "guest", devices: [{ name: "desk", online: true }], error: null });
  expect((await b.api.profiles((await theirs(b)).id)).map((p) => p.email)).toEqual(["anna@example.com"]);
  expect((await a.api.profiles((await theirs(a)).id)).map((p) => p.email)).toEqual(["bob@example.com"]);
  await a.api.renameWorkspace(1, "Desk");
  await b.link.sync();
  expect((await theirs(b)).name).toBe("Desk");
  const kept = readFileSync(join(a.dir, "link.json"), "utf8") + readFileSync(join(b.dir, "link.json"), "utf8");
  expect(kept).not.toContain("laptop");
});

test("a wrong code, a refusal and a used code let nobody in", async () => {
  const a = computer("desk"), b = computer("laptop"), { code, port } = await a.link.showCode(), at = `127.0.0.1:${port}`;
  const wrong = (code!.code[0] === "A" ? "B" : "A") + code!.code.slice(1);
  await expect(b.link.join(at, wrong, 20)).rejects.toThrow(no("code-wrong"));
  const refused = b.link.join(at, code!.code, 20);
  refused.catch(() => {});
  await until(() => a.link.state().asking);
  await a.link.allow(false);
  await expect(refused).rejects.toThrow(no("code-over"));
  expect([a.link.state().devices, b.link.state().devices]).toEqual([[], []]);
  await expect(b.link.join(at, code!.code, 20)).rejects.toThrow();
  expect(b.link.state().role).toBe("none");
});

test("a disconnected computer and one without a key get nothing", async () => {
  const a = computer("desk"), b = computer("laptop");
  await connect(a, b);
  const { port } = a.link.state();
  await a.link.showCode(); // the door for a new one is open, but it leads only to the code
  const say = (o: object) => new Promise((done) => { const r = request({ hostname: "127.0.0.1", port, path: "/state", rejectUnauthorized: false, ...o }, (res) => done(res.statusCode)); r.on("error", () => done("closed")); r.end(); });
  expect(await say({})).toBe("closed");
  await a.link.forget(a.link.state().devices[0]!.id);
  await b.link.sync();
  expect(b.link.state().error).toBe("offline");
});

test("a closed profile goes to the first computer, which can become its home with the sign-ins", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "first");
  await connect(a, b);
  expect(b.link.state().pending).toBe(0);
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "second");
  b.link.closed(bob.id);
  await b.link.sync();
  expect(b.link.state().pending).toBe(0);
  const stored = readdirSync(join(a.dir, "linked"), { recursive: true }).map(String).map((n) => join(a.dir, "linked", n)).filter((n) => !/list\.json$|files$|[0-9a-f]{32}$/.test(n) || /[0-9a-f]{64}$/.test(n));
  expect(stored.some((f) => readFileSync(f, "utf8").includes(KEY))).toBe(false); // the key for sign-ins is closed
  const w = await theirs(a), copy = (await a.api.profiles(w.id))[0]!;
  await expect(a.link.beforeOpen(copy.id)).rejects.toThrow(no("other-home"));
  await take(a, w.id, b);
  await open(a, copy.id);
  expect(cookies(a, copy.id)).toBe("second");
  const state = JSON.parse(readFileSync(join(a.place, String(copy.id), "Local State"), "utf8"));
  expect(a.deps.dpapi.unprotect(Buffer.from(state.os_crypt.encrypted_key, "base64").subarray(5)).toString()).toBe(KEY);
  expect(state.machine).toBeUndefined();
  expect(existsSync(join(a.place, String(copy.id), "Default/Cache"))).toBe(false);
  // The former home learns it before it opens anything.
  await expect(b.link.beforeOpen(bob.id)).rejects.toThrow(no("other-home"));
  await b.link.sync();
  await expect(b.api.updateProfile(bob.id, { note: "x" })).rejects.toThrow(no("other-home"));
});

test("a profile of the first computer moves to the second and back, always with the newest files", async () => {
  const a = computer("desk"), b = computer("laptop"), anna = await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  chrome(a, anna.id, "one");
  await connect(a, b);
  a.used.add(anna.id);
  const w = await theirs(b), copy = (await b.api.profiles(w.id))[0]!;
  await expect(b.link.takeWorkspace(w.id)).rejects.toThrow(no("profile-open"));
  a.used.clear();
  await take(b, w.id);
  await open(b, copy.id);
  expect(cookies(b, copy.id)).toBe("one");
  await expect(a.link.beforeOpen(anna.id)).rejects.toThrow(no("other-home"));
  put(join(b.place, String(copy.id), "Default/Network/Cookies"), "two");
  b.used.add(copy.id);
  await b.link.sync();
  await expect(a.link.takeWorkspace(1)).rejects.toThrow(no("profile-open"));
  b.used.clear();
  b.link.closed(copy.id);
  await until(() => b.link.state().pending === 0);
  await b.link.sync();
  await take(a, 1, b);
  await a.link.beforeOpen(anna.id);
  expect(cookies(a, anna.id)).toBe("two");
  put(join(a.place, String(anna.id), "Default/Network/Cookies"), "three");
  await b.link.sync();
  await take(b, w.id);
  await open(b, copy.id);
  expect(cookies(b, copy.id)).toBe("three");
});

test("a home that does not answer is left only on purpose, and later cannot write over the new one", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "sent");
  await connect(a, b);
  a.box.time = 60_000; // not heard for a minute
  const w = await theirs(a), copy = (await a.api.profiles(w.id))[0]!;
  await expect(a.link.takeWorkspace(w.id)).rejects.toThrow(no("other-offline"));
  await a.link.takeWorkspace(w.id, true);
  await a.api.updateProfile(copy.id, { note: "new home" });
  await b.api.updateProfile(bob.id, { note: "too late" });
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "too late");
  b.link.closed(bob.id);
  await b.link.sync();
  // Nothing is lost: what the former home did stays there as a workspace of its own.
  expect((await b.api.profile(bob.id)).note).toBe("too late");
  expect(cookies(b, bob.id)).toBe("too late");
  expect((await b.api.workspaces()).map((x) => [x.name, x.home === null])).toEqual(expect.arrayContaining([["My PC (laptop)", true], ["My PC", false]]));
  expect((await b.api.profiles((await theirsNamed(b, "My PC")).id)).map((p) => p.note)).toContain("new home");
  expect((await a.api.profile(copy.id)).note).toBe("new home");
  await a.link.beforeOpen(copy.id);
  expect(cookies(a, copy.id)).toBe("sent");
  expect(b.link.state().pending).toBe(0);
});

test("a break in the middle leaves the whole former copy, and the next try finishes it", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "whole");
  await connect(a, b);
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "next");
  put(join(b.place, String(bob.id), "Default/Bookmarks"), "z".repeat(3_000_000));
  const realHold = b.deps.hold;
  b.deps.hold = async (id, work) => { const done = work(); setTimeout(() => void a.link.stop(), 15); return done as never; };
  b.link.closed(bob.id);
  await b.link.sync();
  b.deps.hold = realHold;
  const uid = a.deps.share.profile((await a.api.profiles((await theirs(a)).id))[0]!.id).uid, list = () => JSON.parse(readFileSync(join(a.dir, "linked", uid, "list.json"), "utf8")).files as { name: string; hash: string }[];
  for (const f of list()) expect(existsSync(join(a.dir, "linked", uid, "files", f.hash)), f.name).toBe(true);
  a.deps.port = 0;
  await a.link.start();
  await b.link.readdress(`127.0.0.1:${a.link.state().port}`);
  await b.link.sync();
  expect(b.link.state()).toMatchObject({ pending: 0, error: null });
  expect(list().some((f) => f.name === "Default/Bookmarks")).toBe(true);
});

test("a computer restored from the copy of another one becomes a separate workspace", async () => {
  const a = computer("desk");
  await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  mkdirSync(join(top, "twin"));
  a.store.db.prepare("VACUUM INTO ?").run(join(top, "twin", "data.db"));
  const b = computer("twin");
  await b.api.updateProfile(1, { note: "mine" });
  await connect(a, b);
  expect(await a.api.workspaces()).toHaveLength(2);
  expect(await b.api.workspaces()).toHaveLength(2);
  expect((await b.api.profile(1)).note).toBe("mine");
  expect((await a.api.profile(1)).note).toBe("");
});

test("a deleted workspace disappears on the others too", async () => {
  const a = computer("desk"), b = computer("laptop"), extra = await b.api.createWorkspace("Extra");
  await b.api.createProfile({ workspaceId: extra.id, email: "x@example.com" });
  await connect(a, b);
  expect(await a.api.workspaces()).toHaveLength(3);
  await b.api.remove("workspace", extra.id);
  await b.link.sync();
  await b.link.sync();
  expect(await a.api.workspaces()).toHaveLength(2);
  expect(await b.api.workspaces()).toHaveLength(2);
});

test("only home and private networks may knock", () => {
  for (const ip of ["192.168.1.5", "10.0.0.1", "172.20.1.1", ["100", "100", "1", "1"].join("."), "127.0.0.1", "::1", "::ffff:192.168.0.2", "fe80::1", "fd12::1"]) expect(isPrivate(ip), ip).toBe(true);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "::ffff:1.2.3.4", "2001:db8::1", "", undefined]) expect(isPrivate(ip), String(ip)).toBe(false);
});

test("a profile closed while the program was locked or off is still sent", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "before");
  await connect(a, b);
  await open(b, bob.id);
  b.used.add(bob.id);
  await b.link.sync();
  const w = await theirs(a);
  await expect(a.link.takeWorkspace(w.id)).rejects.toThrow(no("profile-open"));
  // The program ends, Chrome goes on, saves and closes. Nobody sees it.
  await b.link.stop();
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "after");
  b.used.clear();
  const again = createLink(b.deps);
  await again.start();
  expect(again.state().pending).toBe(0);
  await take(a, w.id, { link: again });
  await again.stop();
  const copy = (await a.api.profiles(w.id))[0]!;
  await a.link.beforeOpen(copy.id);
  expect(cookies(a, copy.id)).toBe("after");
});

test("two openings at once bring the files once", async () => {
  const a = computer("desk"), b = computer("laptop"), anna = await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  chrome(a, anna.id, "one");
  await connect(a, b);
  const w = await theirs(b), copy = (await b.api.profiles(w.id))[0]!;
  await b.link.takeWorkspace(w.id);
  let brought = 0;
  b.deps.hold = async (_, work) => { brought++; expect(b.link.state().fetching).toEqual([copy.id]); return work(); };
  await Promise.all([b.link.beforeOpen(copy.id), b.link.beforeOpen(copy.id)]);
  expect(brought).toBe(1);
  expect(b.link.state().fetching).toEqual([]);
  expect(cookies(b, copy.id)).toBe("one");
});

test("many profiles do not mean many looks at the processes", async () => {
  const a = computer("desk"), b = computer("laptop");
  for (let i = 0; i < 30; i++) await b.api.createProfile({ workspaceId: 1, email: `p${i}@example.com` });
  await connect(a, b);
  b.box.looks = 0;
  await b.link.sync();
  expect(b.box.looks).toBeLessThan(4);
});

test("the one who joins can change their mind, and then nobody is let in", async () => {
  const a = computer("desk"), b = computer("laptop"), { code, port } = await a.link.showCode(), joined = b.link.join(`127.0.0.1:${port}`, code!.code, 20);
  joined.catch(() => {});
  await until(() => a.link.state().asking && b.link.state().waiting);
  await b.link.cancel();
  await expect(joined).rejects.toThrow(no("code-over"));
  await expect(a.link.allow(true)).rejects.toThrow(no("code-over"));
  expect(a.link.state().devices).toEqual([]);
});

test("a computer knows the names of the others behind the first one", async () => {
  const a = computer("desk"), b = computer("laptop"), c = computer("office");
  await connect(a, b);
  await connect(a, c);
  await b.link.sync();
  expect(Object.values(b.link.state().names).sort()).toEqual(["desk", "office"]);
  expect((await b.api.workspaces()).map((w) => w.home && b.link.state().names[w.home])).toEqual(expect.arrayContaining(["desk", "office"]));
});

test("an edit made a moment before the move goes along", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  await connect(a, b);
  const w = await theirs(a);
  await b.api.updateProfile(bob.id, { note: "just now" });
  await take(a, w.id, b);
  expect((await a.api.profiles(w.id))[0]!.note).toBe("just now");
  await expect(b.api.updateProfile(bob.id, { note: "later" })).rejects.toThrow(no("other-home"));
  expect(await b.api.workspaces()).toHaveLength(2);
});

test("disconnected, moved by force, connected again: both works stay", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "old");
  await connect(a, b);
  await a.link.forget(a.link.state().devices[0]!.id);
  await b.link.forget(b.link.state().devices[0]!.id);
  const w = await theirs(a);
  await a.link.takeWorkspace(w.id, true);
  const fresh = await b.api.createProfile({ workspaceId: 1, email: "weeks@example.com", note: "weeks of work" });
  chrome(b, fresh.id, "weeks");
  await connect(a, b);
  b.box.time = 40 * 86_400_000;
  await b.link.sync();
  expect((await b.api.profile(fresh.id)).note).toBe("weeks of work");
  expect(cookies(b, fresh.id)).toBe("weeks");
  expect(b.box.gone).toEqual([]);
});

test("when the answer about the move is lost, the newest files still come first", async () => {
  const a = computer("desk"), b = computer("laptop"), anna = await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  chrome(a, anna.id, "newest");
  await connect(a, b);
  const w = await theirs(b), copy = (await b.api.profiles(w.id))[0]!;
  a.deps.share.give(a.deps.share.uidOf(1), b.link.id()); // the first computer has moved it, nobody told the second
  await b.link.sync();
  expect(() => b.link.starting(copy.id)).toThrow(no("files-away"));
  await open(b, copy.id);
  expect(cookies(b, copy.id)).toBe("newest");
});

test("a profile whose files stayed on a disconnected computer does not open empty", async () => {
  const a = computer("desk"), b = computer("laptop"), anna = await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  chrome(a, anna.id, "far");
  await connect(a, b);
  const w = await theirs(b), copy = (await b.api.profiles(w.id))[0]!;
  await take(b, w.id);
  expect(b.link.state().unfetched).toBe(1);
  await b.link.forget(b.link.state().devices[0]!.id);
  await a.link.forget(a.link.state().devices[0]!.id);
  await expect(b.link.beforeOpen(copy.id)).rejects.toThrow(no("files-away"));
  await connect(a, b);
  await open(b, copy.id);
  expect(cookies(b, copy.id)).toBe("far");
});

test("a replaced disk does not send an empty profile over the good copy", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "good");
  await connect(a, b);
  rmSync(join(b.place, String(bob.id)), { recursive: true });
  await open(b, bob.id);
  expect(cookies(b, bob.id)).toBe("good");
});

test("a profile opened again while it is being sent stays to be sent", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "one");
  await connect(a, b);
  b.link.starting(bob.id);
  Object.assign(b.deps.dpapi, { unprotect: (x: Buffer) => { b.link.starting(bob.id); return x.subarray(b.name.length); } });
  await b.link.sync();
  expect(b.link.state().pending).toBe(1);
});

test("one unreadable profile does not stop the others and is named", async () => {
  const a = computer("desk"), b = computer("laptop");
  const [bad, good] = [await b.api.createProfile({ workspaceId: 1, email: "bad@example.com" }), await b.api.createProfile({ workspaceId: 1, email: "good@example.com" })];
  chrome(b, bad.id, "x"); chrome(b, good.id, "y");
  writeFileSync(join(b.place, String(bad.id), "Local State"), JSON.stringify({ os_crypt: { encrypted_key: Buffer.from("DPAPIsomebody else").toString("base64") } }));
  await connect(a, b);
  expect(b.link.state()).toMatchObject({ pending: 1, failed: [bad.id] });
  const uid = b.deps.share.profile(good.id).uid;
  expect(existsSync(join(a.dir, "linked", uid, "list.json"))).toBe(true);
});

test("a list of computers that does not open means no link, not a crash", async () => {
  const a = computer("desk"), b = computer("laptop");
  await connect(a, b);
  await b.link.stop();
  b.box.key = randomBytes(32); // data of somebody else came with another key
  const other = createLink(b.deps);
  expect(other.state()).toMatchObject({ role: "none", devices: [] });
  writeFileSync(join(b.dir, "link.json"), "{ half");
  expect(createLink(b.deps).state().role).toBe("none");
});

test("a third computer takes a workspace from the second through the first", async () => {
  const a = computer("desk", { patience: 5000 }), b = computer("laptop"), c = computer("office"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "travels");
  await connect(a, b);
  await connect(a, c);
  await c.link.sync();
  let id = 0;
  for (const w of await c.api.workspaces()) if (w.home === b.link.id()) id = w.id;
  await take(c, id, b);
  const copy = (await c.api.profiles(id))[0]!;
  await open(c, copy.id);
  expect(cookies(c, copy.id)).toBe("travels");
  await expect(b.api.updateProfile(bob.id, { note: "x" })).rejects.toThrow(no("other-home"));
});

test("an old question and a used up code say so instead of staying forever", async () => {
  const a = computer("desk"), b = computer("laptop"), { code, port } = await a.link.showCode(), joined = b.link.join(`127.0.0.1:${port}`, code!.code, 20);
  joined.catch(() => {});
  await until(() => a.link.state().asking);
  a.box.time = 4 * 60_000;
  await expect(a.link.allow(true)).rejects.toThrow(no("code-over"));
  expect(a.link.state()).toMatchObject({ asking: null, code: null, devices: [] });
  await expect(joined).rejects.toThrow();
  const next = (await a.link.showCode()).code!.code, wrong = (next[0] === "A" ? "B" : "A") + next.slice(1);
  for (let i = 0; i < 5; i++) await b.link.join(`127.0.0.1:${port}`, wrong, 20).catch(() => {});
  expect(a.link.state().code).toMatchObject({ until: 0 });
});

test("sending gives way to a person who opens the profile, and is finished later", async () => {
  const wanted = { now: false }, a = computer("desk"), b = computer("laptop", { awaited: () => wanted.now }), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "one");
  await connect(a, b);
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "two");
  b.link.closed(bob.id);
  wanted.now = true;
  await b.link.sync();
  expect(b.link.state()).toMatchObject({ pending: 1, failed: [], error: null });
  wanted.now = false;
  await b.link.sync();
  expect(b.link.state().pending).toBe(0);
});

test("pressing Cancel in the first moment of joining is not lost", async () => {
  const a = computer("desk"), b = computer("laptop"), { code, port } = await a.link.showCode();
  const joining = b.link.join(`127.0.0.1:${port}`, code!.code, 20);
  joining.catch(() => {});
  await b.link.cancel();
  await expect(Promise.race([joining, new Promise((r) => setTimeout(() => r("still waiting"), 1500))])).rejects.toThrow(no("code-over"));
});

test("a first computer that is known to be silent does not delay every opening", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  await connect(a, b);
  const { port } = a.link.state();
  await a.link.stop();
  await b.link.sync();
  expect(b.link.state().error).toBe("offline");
  const calls: Socket[] = [], deaf = silent((s) => void calls.push(s)).listen(port, "127.0.0.1");
  try {
    const began = Date.now();
    await b.link.beforeOpen(bob.id);
    expect(Date.now() - began).toBeLessThan(1000);
  } finally {
    for (const s of calls) s.destroy();
    deaf.close();
  }
});

test("waiting for a workspace does not read all the data again and again", async () => {
  const a = computer("desk"), b = computer("laptop", { patience: 900 });
  await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  const c = computer("host", { patience: 900 });
  await connect(c, b);
  void a;
  const looks = vi.spyOn(c.deps.share, "list"), w = await theirs(c);
  await b.link.stop(); // seen a moment ago, but silent now
  looks.mockClear();
  await expect(c.link.takeWorkspace(w.id)).rejects.toThrow();
  expect(looks.mock.calls.length).toBeLessThan(4);
});

test("stopping waits for the work that is going on, so the data can be closed after it", async () => {
  const a = computer("desk"), b = computer("laptop"), bob = await b.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  chrome(b, bob.id, "one");
  await connect(a, b);
  put(join(b.place, String(bob.id), "Default/Network/Cookies"), "two".repeat(100_000));
  b.link.closed(bob.id);
  let done = false;
  void b.link.sync().finally(() => (done = true));
  await new Promise((r) => setTimeout(r, 5));
  await b.link.stop();
  await new Promise((r) => setImmediate(r));
  expect(done).toBe(true);
});

test("a profile whose files stayed on a lost computer can be started anew, but only on purpose", async () => {
  const a = computer("desk"), b = computer("laptop"), anna = await a.api.createProfile({ workspaceId: 1, email: "anna@example.com" });
  chrome(a, anna.id, "there");
  await connect(a, b);
  const w = await theirs(b), copy = (await b.api.profiles(w.id))[0]!;
  await b.link.takeWorkspace(w.id);
  await b.link.forget(b.link.state().devices[0]!.id);
  await expect(open(b, copy.id)).rejects.toThrow(no("files-away"));
  await b.link.beforeOpen(copy.id, true);
  b.link.starting(copy.id);
  await open(b, copy.id);
});

test("computers are linked only when the key is on the disk, or a quick exit would lose the link", async () => {
  let saved = () => {};
  const ready = new Promise<void>((done) => (saved = done)), a = computer("desk", { ready: () => ready }), b = computer("laptop", { ready: () => ready });
  let shown = false, asked = false;
  const code = a.link.showCode().then((s) => ((shown = true), s));
  const refused = b.link.join("127.0.0.1:9", "AAAAAAAA").catch(() => (asked = true));
  await new Promise((r) => setTimeout(r, 300));
  expect([shown, asked]).toEqual([false, false]);
  saved();
  expect((await code).code).not.toBeNull();
  await refused;
});

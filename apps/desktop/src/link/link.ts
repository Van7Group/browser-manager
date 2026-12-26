import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { Agent } from "node:https";
import { join } from "node:path";
import { AppError, joinPairing, openPairing, type ErrorCode, type Gone, type LinkState, type Mark, type Share, type SharedWorkspace } from "@browser-manager/core";
import type { Dpapi } from "../chrome/dpapi.ts";
import { writeSafely } from "../safely.ts";
import { checkManifest, createCopies, describe, fetchProfile, type Manifest, type Source } from "./files.ts";
import { call, callJson, listen, ownAddresses, readJson, type Peer } from "./net.ts";

export const PORT = 17820;
const PAIR = "pair", PAIR_KEY = createHash("sha256").update("browser-manager: not a secret, the code protects this step").digest();
const ONLINE = 30_000, EVERY = 10_000, ASK_LIFE = 3 * 60_000;

interface Device { id: string; name: string; key: string }
interface Host extends Device { address: string; port: number }
/** Kept closed with the key of the passwords. */
interface Hidden { devices: Device[]; host: Host | null }
/** What is known without the key. The lists hold names (uid) of profiles. */
interface Open {
  id: string;
  guest: boolean;
  /** To send when they are closed. */
  dirty: string[];
  /** The newest files are elsewhere: in the copies here or on the first computer. */
  fetch: string[];
  /** The first computer has a copy. */
  stored: string[];
  /** Copies here that are out of date and must go. */
  drop: string[];
  /** Folders of profiles deleted by their home. They wait for 30 days. */
  later: { id: number; uid: string; at: number }[];
  /** What the first computer has confirmed of own workspaces, and which computer that was. */
  sent: Record<string, string>;
  host: string;
}
const blank = (id = randomBytes(16).toString("hex")): Open => ({ id, guest: false, dirty: [], fetch: [], stored: [], drop: [], later: [], sent: {}, host: "" });
const KEEP = 30 * 86_400_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface LinkDeps {
  dir: string;
  name: string;
  key(): Buffer | null;
  /** The key is on the disk. On the very first start Windows needs some seconds for it. */
  ready?(): Promise<void>;
  share: Share;
  dpapi: Dpapi;
  place(): string;
  /** One look at the processes, then answers about any profile. */
  used(): (id: number) => boolean;
  hold<T>(id: number, work: () => Promise<T>): Promise<T>;
  /** Somebody waits for this profile to open: sending it can go on later. */
  awaited?(id: number): boolean;
  /** Data of other computers has changed here. */
  changed(): void;
  gone(ids: number[]): unknown;
  /** How long to wait for the present home to hand a workspace over. */
  patience?: number;
  port?: number;
  now?: () => number;
}

/** One computer listens, the others connect to it and exchange everything through it. */
export function createLink(deps: LinkDeps) {
  const { dir, share, dpapi } = deps, now = deps.now ?? Date.now, file = join(dir, "link.json"), wantedPort = deps.port ?? PORT;
  const secret = () => { const k = deps.key(); if (!k) throw new AppError("secrets-locked", "there is no key"); return k; };
  let open = blank(), sealed: string | null = null, hidden: Hidden | null = null;
  if (existsSync(file)) {
    try {
      const { sealed: closed, ...rest } = JSON.parse(readFileSync(file, "utf8")) as Open & { sealed: string | null };
      if (!/^[0-9a-f]{32}$/.test(rest.id)) throw new Error("no id");
      sealed = closed;
      open = { ...blank(), ...rest };
    } catch (e) {
      console.error("link:", (e as Error).message); // the computers can be linked again; everything else must go on
      renameSync(file, `${file}.bad`);
    }
  }
  function unseal(): Hidden {
    if (!deps.key()) { hidden = null; throw new AppError("secrets-locked", "there is no key"); }
    if (hidden) return hidden;
    if (!sealed) return (hidden = { devices: [], host: null });
    try {
      const raw = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", secret(), raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from("link"));
      d.setAuthTag(raw.subarray(-16));
      return (hidden = JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString("utf8")));
    } catch {
      console.error("link: the list of computers does not open with this key");
      open.guest = false;
      return (hidden = { devices: [], host: null });
    }
  }
  function save(next?: Hidden): void {
    if (next) {
      const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", secret(), iv).setAAD(Buffer.from("link"));
      sealed = Buffer.concat([iv, c.update(JSON.stringify(next)), c.final(), c.getAuthTag()]).toString("base64");
      hidden = next;
      open = { ...open, guest: next.host !== null }; // known without the key
    }
    writeSafely(file, JSON.stringify({ ...open, sealed }));
  }
  function change(next: Partial<Open>): void {
    open = { ...open, ...next };
    save();
  }
  const plus = (list: string[], uids: string[]) => [...new Set([...list, ...uids])];
  const minus = (list: string[], uids: string[]) => { const out = new Set(uids); return list.filter((u) => !out.has(u)); };
  const stamps = new Map<string, number>(); // grows with every new use: a sending that began earlier does not count for it
  function dirty(uids: string[]): void {
    for (const u of uids) stamps.set(u, (stamps.get(u) ?? 0) + 1);
    if (uids.some((u) => !open.dirty.includes(u))) change({ dirty: plus(open.dirty, uids) });
  }

  const copies = createCopies(join(dir, "linked"), deps.key);
  const listeners = new Set<(s: LinkState) => void>(), failed = new Map<string, ErrorCode>();
  /** Other computers: when they were heard, and what they are using, as they said the last time. */
  const seen = new Map<string, { at: number; busy: Set<string> | null; told: number }>(), wanted = new Map<string, { to: string; until: number }>();
  function heard(device: string): void {
    const d = seen.get(device);
    if (d) d.at = now();
    else seen.set(device, { at: now(), busy: null, told: 0 });
  }
  const online = (device: string) => now() - (seen.get(device)?.at ?? 0) < ONLINE;
  let server: Awaited<ReturnType<typeof listen>> | null = null, pairing: ReturnType<typeof openPairing> | null = null;
  let asking: { device: Device; words: number[]; ticket: string; answer: "wait" | "yes" | "no"; until: number } | null = null;
  let stopped = false, others: Record<string, string> = {};
  const fetching = new Map<number, Promise<void>>();
  let waiting: { name: string; words: number[] } | null = null, error: ErrorCode | null = null, hostSeen = 0, timer: NodeJS.Timeout | undefined;

  function state(): LinkState {
    const h = deps.key() ? unseal() : null, fresh = (at = 0) => now() - at < ONLINE;
    const code = pairing && asking?.answer !== "wait" ? { code: pairing.code, until: pairing.over() ? 0 : pairing.until } : null;
    return {
      role: h?.host ? "guest" : h?.devices.length || server ? "host" : "none", name: deps.name, addresses: ownAddresses(), port: server?.port ?? wantedPort, code,
      asking: asking?.answer === "wait" && now() < asking.until ? { name: asking.device.name, words: asking.words } : null, waiting,
      devices: h?.host ? [{ id: h.host.id, name: h.host.name, online: fresh(hostSeen) }] : (h?.devices ?? []).map((d) => ({ id: d.id, name: d.name, online: fresh(seen.get(d.id)?.at) })),
      pending: open.dirty.length, failed: [...failed.keys()].flatMap((u) => share.owner(u)?.id ?? []), unfetched: h?.host ? open.fetch.length : 0, fetching: [...fetching.keys()], names: names(), error,
    };
  }
  /** Everybody this computer has heard of. */
  function names(): Record<string, string> {
    const h = deps.key() ? unseal() : null;
    return { ...others, ...Object.fromEntries([...(h?.devices ?? []), ...(h?.host ? [h.host] : [])].map((d) => [d.id, d.name])) };
  }
  let told = "";
  function tell(): void {
    const s = state(), text = JSON.stringify(s);
    if (text === told) return;
    told = text;
    for (const cb of listeners) cb(s);
  }
  const about = () => JSON.stringify({ id: open.id, name: deps.name });
  function deviceOf(text: string, key: Buffer): Device {
    let d: { id?: unknown; name?: unknown } = {};
    try { d = JSON.parse(text); } catch {}
    if (typeof d?.id !== "string" || !/^[0-9a-f]{32}$/.test(d.id) || typeof d.name !== "string" || !d.name.trim() || d.id === open.id) throw new AppError("code-wrong", "who is it?");
    return { id: d.id, name: d.name.trim().slice(0, 60), key: key.toString("base64") };
  }
  const markFor = (uid: string) => share.list().find((m) => m.uid === uid);
  const uidsOf = (workspace: string) => share.profiles(workspace).map((p) => p.uid);

  /** Copies that are out of date. The wish to remove them is written first, so a power cut cannot leave them looking fresh. */
  function dropCopies(uids: string[] = []): void {
    if (uids.length) change({ drop: plus(open.drop, uids) });
    if (!open.drop.length) return;
    const left = open.drop.filter((u) => { try { copies.drop(u); return false; } catch { return true; } });
    change({ drop: left });
  }
  const copyOf = (uid: string) => (open.drop.includes(uid) ? null : copies.manifest(uid));
  const gone = (list: Gone[]) => change({ later: [...open.later, ...list.map((g) => ({ ...g, at: now() }))] });
  /** A profile that came back to its home gets its folder again; what nobody wanted for 30 days goes. */
  function settle(): void {
    if (!open.later.length) return;
    const old: number[] = [], stay = open.later.filter((g) => {
      const back = share.owner(g.uid);
      if (back) {
        try {
          const from = join(deps.place(), String(g.id)), to = join(deps.place(), String(back.id));
          if (existsSync(from) && !existsSync(to)) renameSync(from, to);
          return false;
        } catch {
          return true;
        }
      }
      if (now() - g.at < KEEP) return true;
      old.push(g.id);
      return false;
    });
    if (stay.length !== open.later.length) change({ later: stay });
    if (old.length) deps.gone(old);
  }

  /** Takes over what another computer sent. Own work that nobody has confirmed is never replaced: it stays as a separate workspace. */
  function accept(s: SharedWorkspace): boolean {
    const here = markFor(s.uid), comes = s.home === open.id && here?.home !== open.id;
    if (here?.home === open.id && s.epoch > here.epoch) {
      const used = deps.used(), own = share.profiles(s.uid);
      if (open.sent[s.uid] !== `${here.epoch}.${here.version}` || own.some((p) => open.dirty.includes(p.uid) || fetching.has(p.id) || used(p.id))) {
        const ids = new Set(own.map((p) => p.id));
        share.renew([s.uid], deps.name);
        const fresh = share.list().filter((m) => m.home === open.id).flatMap((m) => share.profiles(m.uid)).filter((p) => ids.has(p.id));
        if (open.guest) dirty(fresh.map((p) => p.uid));
      }
    }
    const uids = Array.isArray(s.profiles) ? s.profiles.map((p) => String(p?.uid)) : [];
    if (comes || (s.home === open.id && here && s.epoch > here.epoch)) change({ fetch: plus(open.fetch, open.guest ? uids : uids.filter((u) => /^[0-9a-f]{32}$/.test(u) && copyOf(u))) }); // before it becomes ours, or a power cut would hide this
    const done = share.apply(s, gone);
    settle();
    return done;
  }

  /** The copy of a profile of this computer, made when somebody becomes its home. Nobody may open it here any more, so it cannot change. */
  async function copyOwn(uid: string, id: number): Promise<Manifest | null> {
    const stored = copyOf(uid), root = join(deps.place(), String(id));
    if (stored || !existsSync(root)) return stored;
    return deps.hold(id, async () => {
      if (deps.used()(id)) throw new AppError("profile-open", "the files are being written");
      const { manifest, read } = await describe(root, dpapi), lack = new Set(copies.missing(uid, manifest));
      for (const f of manifest.files) if (lack.delete(f.hash)) await copies.put(uid, f, read(f.hash));
      copies.commit(uid, manifest);
      return manifest;
    });
  }
  const inUse = (workspace: string, used: (id: number) => boolean) => share.profiles(workspace).some((p) => used(p.id) || fetching.has(p.id));
  /** This computer is the home and gives it away. From this moment nothing can be changed here. */
  function give(uid: string, to: string): void {
    const uids = uidsOf(uid);
    if (!open.guest) dropCopies(uids.filter((u) => !open.fetch.includes(u))); // the folders here are newer than any former copy
    share.give(uid, to);
    change({ fetch: minus(open.fetch, uids) });
    deps.changed();
  }
  /** On the listening computer: `to` wants to be the home. Only the present home can agree, unless it is silent and a person decided so. */
  async function move(uid: string, to: string, force: boolean): Promise<void> {
    const homeNow = () => share.home(uid);
    if (!markFor(uid)) throw new AppError("not-found", "workspace");
    const home = homeNow();
    if (home === to) return;
    if (home === open.id) {
      if (inUse(uid, deps.used())) throw new AppError("profile-open", "a profile is open on the other computer");
      return give(uid, to);
    }
    if (force && !online(home)) {
      if (to === open.id) change({ fetch: plus(open.fetch, uidsOf(uid).filter((u) => copyOf(u))) });
      share.give(uid, to);
      return deps.changed();
    }
    if (online(home) && seen.get(home)?.busy?.has(uid)) throw new AppError("profile-open", "a profile is open or not sent yet");
    const asked = seen.get(home)?.told ?? 0, end = Date.now() + (deps.patience ?? 25_000);
    wanted.set(uid, { to, until: now() + 40_000 });
    try {
      while (Date.now() < end) {
        await pause(100);
        if (homeNow() === to) return;
        const d = seen.get(home);
        if (d && d.told > asked && d.busy?.has(uid)) throw new AppError("profile-open", "a profile is open or not sent yet");
      }
    } finally {
      wanted.delete(uid);
    }
    throw new AppError(online(home) ? "profile-open" : "other-offline", "the present home did not hand it over");
  }

  async function handle(device: string, method: string, [first = "", uid = "", hash = ""]: string[], req: IncomingMessage): Promise<unknown> {
    if (device === PAIR) return pair(method, first, req);
    const route = `${method} ${first}`, body = () => readJson(req);
    const known = online(device);
    heard(device);
    if (!known) tell();
    if (route === "GET state") return { marks: share.list(), names: { ...names(), [open.id]: deps.name } };
    if (route === "GET workspace") return share.read(uid);
    if (route === "PUT workspace") {
      const s = (await body()) as SharedWorkspace, here = markFor(uid);
      const heir = s?.home === device || s?.home === open.id || unseal().devices.some((d) => d.id === s?.home);
      if (s?.uid !== uid || !heir || (here && here.home !== device) || (s.home !== device && !here)) throw new AppError("other-home", "not the home of this workspace");
      if (accept(s)) deps.changed();
      return null;
    }
    if (route === "POST mine") {
      const { uids, busy } = await body();
      if (!Array.isArray(uids) || !Array.isArray(busy)) throw new AppError("invalid", "list");
      seen.set(device, { at: now(), busy: new Set(busy), told: (seen.get(device)?.told ?? 0) + 1 });
      if (share.prune(device, uids, gone)) deps.changed();
      return { wanted: [...wanted].filter(([w, x]) => x.until > now() && uids.includes(w)).map(([w, x]) => ({ uid: w, to: x.to })) };
    }
    if (route === "POST take") return move(uid, device, (await body())?.force === true);
    const m = share.owner(uid);
    if (!m || m.home !== device) throw new AppError("other-home", "not the home of this profile"); // only the home reads and writes files
    if (route === "GET files") return hash ? { stream: await copies.blob(uid, hash) } : copyOwn(uid, m.id);
    if (route === "POST files") return copies.missing(uid, checkManifest(await body()));
    if (route === "POST done") return copies.commit(uid, checkManifest(await body()));
    if (route === "PUT files") {
      const size = Number(req.headers["content-length"] ?? NaN);
      if (!Number.isSafeInteger(size) || size < 0) throw new AppError("invalid", "size");
      const data = async function* () { for await (const p of req) { heard(device); yield p as Buffer; } };
      return copies.put(uid, { name: req.headers["x-name"] === "key" ? "chrome.key" : "Default/file", size, hash }, data());
    }
    throw new AppError("invalid", "unknown request");
  }
  async function pair(method: string, step: string, req: IncomingMessage): Promise<unknown> {
    const body = await readJson(req, 10_000);
    if (method !== "POST" || !body) throw new AppError("invalid", "unknown request");
    if (step === "stop") {
      if (asking?.ticket === body.ticket && asking!.answer === "wait") asking!.answer = "no";
      return tell();
    }
    if (step === "answer") return { answer: asking && asking.ticket === body.ticket && now() < asking.until ? asking.answer : "no" };
    if (!pairing) throw new AppError("code-over", "there is no code");
    if (step === "hello") return pairing.answer(body);
    if (step !== "proof") throw new AppError("invalid", "unknown request");
    try {
      const { key, words, about: who, tag } = pairing.finish(body.id, body.tag), ticket = randomBytes(16).toString("hex");
      asking = { device: deviceOf(who, key), words, ticket, answer: "wait", until: now() + ASK_LIFE };
      return { tag, ticket };
    } finally {
      tell();
    }
  }
  async function serve(): Promise<void> {
    if (server) return;
    try {
      server = await listen(wantedPort, (id) => {
        if (id === PAIR) return (pairing && !pairing.over()) || (asking && now() < asking.until) ? PAIR_KEY : null;
        try { const d = unseal().devices.find((x) => x.id === id); return d ? Buffer.from(d.key, "base64") : null; } catch { return null; }
      }, handle);
      error = null;
    } catch (e) {
      error = e instanceof AppError ? e.code : "port-busy";
      throw e;
    }
  }

  // The computer that connects.
  const peer = (): Peer => { const h = unseal().host; if (!h) throw new AppError("invalid", "not connected"); return { address: h.address, port: h.port, id: open.id, key: Buffer.from(h.key, "base64") }; };
  /** One connection for all the files of a profile. */
  async function connected<T>(work: (to: Peer) => Promise<T>): Promise<T> {
    const agent = new Agent({ keepAlive: true, maxSockets: 1, maxCachedSessions: 0 });
    try { return await work({ ...peer(), agent }); } finally { agent.destroy(); }
  }
  const remote = (to: Peer): Source => ({
    manifest: (uid) => callJson(to, "GET", `/files/${uid}`, { wait: 30 * 60_000 }),
    blob: async (uid, hash) => call(to, "GET", `/files/${uid}/${hash}`),
  });
  let foreignSays: string[] = []; // own workspaces the first computer knows
  function report() {
    const own = share.list().filter((m) => m.home === open.id).map((m) => m.uid), used = deps.used();
    const busy = own.filter((w) => inUse(w, used) || uidsOf(w).some((u) => open.dirty.includes(u) || (open.fetch.includes(u) && copyOf(u))));
    return { uids: [...new Set([...own, ...foreignSays])], busy };
  }
  const put = async (uid: string) => {
    const s = share.read(uid);
    await callJson(peer(), "PUT", `/workspace/${uid}`, { body: s, wait: 120_000 });
    if (s.home === open.id) change({ sent: { ...open.sent, [uid]: `${s.epoch}.${s.version}` } });
  };

  async function exchange(): Promise<void> {
    const { marks, names: known } = (await callJson(peer(), "GET", "/state")) as { marks: Mark[]; names: Record<string, string> }, theirs = new Map(marks.map((m) => [m.uid, m]));
    hostSeen = now();
    others = Object.fromEntries(Object.entries(known ?? {}).filter(([id]) => id !== open.id).map(([id, name]) => [id, String(name).slice(0, 60)]));
    let changed = false, trouble: unknown = null;
    /** One workspace that does not fit must not stop the others. */
    const each = async (work: () => Promise<unknown>) => {
      try { await work(); } catch (e) {
        if (!(e instanceof AppError) || e.code === "offline" || e.code === "secrets-locked") throw e;
        trouble ??= e;
      }
    };
    const twins = share.list().filter((m) => { const t = theirs.get(m.uid); return m.home === open.id && t && t.home !== open.id && t.epoch <= m.epoch; }).map((m) => m.uid);
    if (twins.length) {
      share.renew(twins, deps.name);
      allDirty();
      changed = true;
    }
    for (const m of share.list()) {
      const t = theirs.get(m.uid);
      if (m.home !== open.id) {
        if (t?.home === open.id && t.epoch < m.epoch) await each(() => put(m.uid)); // handed over, but the word was lost
        continue;
      }
      if (t && t.epoch > m.epoch) continue; // the home was moved, its new state comes below
      if (t && t.epoch === m.epoch && t.version > m.version) share.outrun(m.uid, t.version); // this computer went back in time
      if (!t || t.epoch !== m.epoch || t.version !== m.version || open.sent[m.uid] !== `${m.epoch}.${m.version}`) await each(() => put(m.uid));
    }
    const deleted = new Set(share.deleted()), here = new Map(share.list().map((m) => [m.uid, m]));
    foreignSays = marks.filter((t) => t.home === open.id && !deleted.has(t.uid)).map((t) => t.uid);
    for (const t of marks) {
      if (t.home === open.id && deleted.has(t.uid)) continue; // the other computer has not heard of it yet
      const m = here.get(t.uid);
      if (t.home === open.id ? m && m.epoch >= t.epoch : m && (m.epoch > t.epoch || (m.epoch === t.epoch && m.version >= t.version))) continue;
      await each(async () => { changed = accept(await callJson(peer(), "GET", `/workspace/${t.uid}`, { wait: 120_000 })) || changed; });
    }
    changed = share.prune(null, marks.map((m) => m.uid), gone) > 0 || changed;
    settle();
    if (changed) deps.changed();
    const { wanted: wishes } = (await callJson(peer(), "POST", "/mine", { body: report() })) as { wanted: { uid: string; to: string }[] };
    const busy: string[] = wishes.length ? report().busy : [];
    for (const { uid, to } of wishes) {
      if (busy.includes(uid) || markFor(uid)?.home !== open.id) continue;
      give(uid, to); // first here, so that nothing can be changed after the state was sent
      await each(() => put(uid));
    }
    if (trouble) throw trouble;
  }

  let turning: Promise<void> | null = null, next: Promise<void> | null = null;
  /** One exchange at a time, and never more than one waiting. */
  function pulse(): Promise<void> {
    if (!deps.key() || !unseal().host) return Promise.resolve();
    if (!turning) return (turning = exchange().finally(() => (turning = null)));
    return (next ??= turning.catch(() => {}).then(() => { next = null; return pulse(); }));
  }

  async function send(uid: string): Promise<void> {
    const p = share.owner(uid), clean = () => { failed.delete(uid); change({ dirty: minus(open.dirty, [uid]) }); };
    if (!p || p.home !== open.id) return clean();
    if (open.fetch.includes(uid)) {
      if (!copyOf(uid)) return clean(); // it was not opened here, the first computer has it
      await bring(p.id, uid);
    }
    const root = join(deps.place(), String(p.id));
    if (deps.used()(p.id)) return; // when it is closed
    if (!existsSync(root)) return clean();
    let gave = false;
    const step = () => { if (ended || deps.awaited?.(p.id)) { gave = true; throw new AppError("profile-open", "it is needed now"); } };
    const slowly = async function* (source: AsyncIterable<Buffer>) { for await (const part of source) { step(); yield part; } };
    await deps.hold(p.id, async () => {
      if (deps.used()(p.id)) return;
      const stamp = stamps.get(uid), { manifest, read } = await describe(root, dpapi, step);
      await connected(async (to) => {
        const lack = new Set<string>(await callJson(to, "POST", `/files/${uid}`, { body: manifest }));
        for (const f of manifest.files) {
          if (!lack.delete(f.hash)) continue;
          step();
          await callJson(to, "PUT", `/files/${uid}/${f.hash}`, { stream: slowly(read(f.hash)), size: f.size, wait: 10 * 60_000, name: f.name === "chrome.key" ? "key" : "file" });
        }
        await callJson(to, "POST", `/done/${uid}`, { body: manifest, wait: 120_000 });
      });
      change({ stored: plus(open.stored, [uid]) });
      if (stamps.get(uid) === stamp) clean();
    }).catch((e) => { if (!gave) throw e; }); // it stays in the list and goes when it is closed
  }
  let sending: Promise<void> | null = null;
  const upload = () => (sending ??= (async () => {
    for (const uid of [...open.dirty]) {
      if (ended || !deps.key() || !unseal().host) return;
      try {
        await send(uid);
      } catch (e) {
        if (e instanceof AppError && (e.code === "offline" || e.code === "secrets-locked")) throw e;
        failed.set(uid, e instanceof AppError ? e.code : "failed"); // the others go on, this one is tried again later
        console.error("link: a profile was not sent:", (e as Error).message);
      }
      tell();
    }
  })().finally(() => (sending = null)));

  let ended = false;
  const going = new Set<Promise<unknown>>();
  function sync(): Promise<void> {
    if (ended) return Promise.resolve();
    const work = syncNow().finally(() => going.delete(work));
    going.add(work);
    return work;
  }
  async function syncNow(): Promise<void> {
    if (!deps.key() || !unseal().host) return tell();
    let problem = null as ErrorCode | null;
    const note = (e: unknown) => {
      problem ??= e instanceof AppError ? e.code : "failed";
      if (!(e instanceof AppError)) console.error("link:", (e as Error).message);
    };
    await pulse().catch(note);
    if (problem !== "offline" && !ended && open.dirty.length) {
      await upload().catch(note);
      if (deps.key() && unseal().host) await pulse().catch(note);
    }
    error = problem;
    tell();
  }

  /** The newest files of a profile come into its folder. */
  function bring(id: number, uid: string): Promise<void> {
    let coming = fetching.get(id);
    if (coming) return coming;
    const work = async () => {
      if (copyOf(uid)) {
        await deps.hold(id, () => fetchProfile({ manifest: async (u) => copies.manifest(u), blob: copies.blob }, uid, deps.place(), id, dpapi));
        change({ fetch: minus(open.fetch, [uid]), drop: plus(open.drop, [uid]) });
        return dropCopies();
      }
      if (!unseal().host) throw new AppError("files-away", "the files are on another computer");
      await pulse();
      const found = await deps.hold(id, () => connected((to) => fetchProfile(remote(to), uid, deps.place(), id, dpapi)));
      change({ fetch: minus(open.fetch, [uid]), stored: found ? plus(open.stored, [uid]) : minus(open.stored, [uid]) });
    };
    fetching.set(id, coming = Promise.resolve().then(work).finally(() => { fetching.delete(id); tell(); }));
    tell();
    return coming;
  }

  function parse(text: string): { address: string; port: number } {
    const m = /^\s*([\w.-]+)(?::(\d{1,5}))?\s*$/.exec(text), port = Number(m?.[2] ?? PORT);
    if (!m || port < 1 || port > 65535) throw new AppError("invalid", "address");
    return { address: m[1]!, port };
  }
  const allDirty = () => dirty(share.list().filter((m) => m.home === open.id).flatMap((m) => uidsOf(m.uid)));

  return {
    state, sync,
    id: () => open.id,
    onChange(cb: (s: LinkState) => void) { listeners.add(cb); return () => void listeners.delete(cb); },
    async start(): Promise<void> {
      ended = false;
      clearInterval(timer);
      timer = setInterval(() => void sync(), EVERY);
      timer.unref();
      if (!sealed) return; // never linked: nothing to look at
      dropCopies();
      if (!deps.key()) return;
      copies.sweep(new Set([...share.everyProfile(), ...open.later.map((g) => g.uid)]));
      if (unseal().devices.length && !unseal().host) await serve().catch(() => {});
      await sync();
    },
    async stop(): Promise<void> {
      clearInterval(timer);
      ended = true;
      const door = server;
      server = null;
      const all = Promise.allSettled([door?.close(), ...going, turning, ...fetching.values()]);
      await Promise.race([all, pause(3000)]); // the data is closed after this; a computer that does not answer is not waited for
    },
    async showCode(): Promise<LinkState> {
      secret();
      await deps.ready?.();
      if (unseal().host) throw new AppError("invalid", "this computer is connected to another one");
      await serve();
      pairing?.cancel();
      asking = null;
      pairing = openPairing(about(), now);
      tell();
      return state();
    },
    async cancel(): Promise<void> {
      stopped = true;
      pairing?.cancel();
      pairing = null;
      if (asking?.answer === "wait") asking.answer = "no";
      if (server && !unseal().devices.length) setTimeout(() => { if (!pairing && !unseal().devices.length) { void server?.close(); server = null; tell(); } }, 3000).unref(); // the other one still asks for the answer
      tell();
    },
    async allow(yes: boolean): Promise<void> {
      if (!asking || asking.answer !== "wait" || now() >= asking.until) {
        asking = pairing = null;
        tell();
        throw new AppError("code-over", "nobody is waiting");
      }
      const { device } = asking;
      if (yes) heard(device.id);
      if (yes) save({ ...unseal(), devices: [...unseal().devices.filter((d) => d.id !== device.id), device] });
      asking.answer = yes ? "yes" : "no";
      pairing = null;
      tell();
    },
    async join(address: string, code: string, every = 1000): Promise<void> {
      stopped = false; // before the first question: "Cancel" may be pressed while it is on its way
      secret();
      await deps.ready?.();
      const h = unseal();
      if (h.host || h.devices.length) throw new AppError("invalid", "this computer is linked already");
      const door: Peer = { ...parse(address), id: PAIR, key: PAIR_KEY };
      const me = joinPairing(code, about()), answer = await callJson(door, "POST", "/hello", { body: me.hello });
      const { tag, ticket } = await callJson(door, "POST", "/proof", { body: { id: answer.id, tag: me.check(answer) } });
      const { key, words, about: who } = me.finish(tag), device = deviceOf(who, key);
      waiting = { name: device.name, words };
      tell();
      try {
        for (;;) {
          if (stopped) {
            await callJson(door, "POST", "/stop", { body: { ticket } }).catch(() => {});
            throw new AppError("code-over", "stopped here");
          }
          const { answer: said } = await callJson(door, "POST", "/answer", { body: { ticket } });
          if (said === "yes") break;
          if (said !== "wait") throw new AppError("code-over", "the other computer refused");
          await new Promise((r) => setTimeout(r, every));
        }
        if (open.host !== device.id) open = { ...open, host: device.id, sent: {}, stored: [] };
        save({ devices: [], host: { ...device, address: door.address, port: door.port } });
        allDirty();
      } finally {
        waiting = null;
        tell();
      }
      await pulse().catch((e) => (error = e instanceof AppError ? e.code : "failed"));
      void sync(); // many profiles take long, nobody has to wait for them
    },
    /** The other computer moved to another address. */
    async readdress(text: string): Promise<void> {
      const h = unseal(), { address, port } = parse(text);
      if (!h.host) throw new AppError("invalid", "not connected");
      save({ ...h, host: { ...h.host, address, port } });
      await sync();
    },
    /** What was received stays here to look at. */
    async forget(id: string): Promise<void> {
      const h = unseal();
      save(h.host?.id === id ? { ...h, host: null } : { ...h, devices: h.devices.filter((d) => d.id !== id) });
      server?.drop(id);
      seen.delete(id);
      if (!unseal().devices.length && server) { await server.close(); server = null; }
      tell();
    },
    async takeWorkspace(id: number, force = false): Promise<void> {
      const uid = share.uidOf(id), homeNow = () => markFor(uid)?.home;
      if (homeNow() === open.id) return;
      if (!unseal().host) return move(uid, open.id, force);
      await callJson(peer(), "POST", `/take/${uid}`, { body: { force }, wait: 60_000 });
      await pulse();
      if (homeNow() !== open.id) await pulse(); // the first one may have begun before the move
      tell();
      if (homeNow() !== open.id) throw new AppError("other-offline", "it did not come");
    },
    /** Called before Chrome starts. Brings the newest files when they are elsewhere. `anew`: a person does without the files of a computer that is not connected any more. */
    async beforeOpen(id: number, anew = false): Promise<void> {
      const mine = () => { const p = share.profile(id); if (p.home !== null) throw new AppError("other-home", "this profile opens on another computer"); return p; };
      const { uid } = mine();
      if (deps.key() && unseal().host) {
        const asking = pulse().catch(() => {});
        if (error !== "offline") await Promise.race([asking, pause(3000)]); // the home may have been moved a moment ago
        mine();
        if (open.stored.includes(uid) && !open.fetch.includes(uid) && !existsSync(join(deps.place(), String(id)))) change({ fetch: plus(open.fetch, [uid]) }); // the disk was replaced
      }
      if (anew && !(deps.key() && unseal().host) && !copyOf(uid)) change({ fetch: minus(open.fetch, [uid]) });
      if (open.fetch.includes(uid)) await bring(id, uid);
      mine();
    },
    /** The last look, in the same moment when Chrome starts. */
    starting(id: number): void {
      const p = share.profile(id);
      if (p.home !== null) throw new AppError("other-home", "this profile opens on another computer");
      if (open.fetch.includes(p.uid)) throw new AppError("files-away", "the newest files are not here yet");
      if (open.guest) dirty([p.uid]); // from now on, or a power cut would hide what Chrome has written
    },
    /** Chrome of this profile was seen working, whoever started it. */
    opened(id: number): void {
      if (!open.guest) return;
      const p = share.profile(id);
      if (p.home === null) dirty([p.uid]);
    },
    closed(id: number): void {
      if (!open.guest) return;
      try {
        const p = share.profile(id);
        if (p.home !== null) return;
        dirty([p.uid]);
        void sync();
      } catch (e) {
        console.error("link:", (e as Error).message);
      }
    },
  };
}
export type Link = ReturnType<typeof createLink>;

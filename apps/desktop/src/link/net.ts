import type { IncomingMessage, ServerResponse } from "node:http";
import { Agent, createServer, request as httpsRequest, type RequestOptions, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError, type ErrorCode } from "@browser-manager/core";

/** Ordinary TLS. Instead of certificates both sides prove that they have the key made by the one-time code, and every connection gets its own keys. */
const TLS = { ciphers: "ECDHE-PSK-CHACHA20-POLY1305", minVersion: "TLSv1.2", maxVersion: "TLSv1.2" } as const;
const JSON_LIMIT = 200_000_000;

/** Home and private networks, Tailscale included. */
export function isPrivate(address = ""): boolean {
  const ip = address.replace(/^::ffff:/i, "").toLowerCase(), [a = 0, b = 0] = ip.split(".").map(Number);
  if (ip.includes(":")) return ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254);
}
export const ownAddresses = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal && isPrivate(i.address)).map((i) => i!.address);

export async function readJson(from: AsyncIterable<Buffer>, limit = JSON_LIMIT): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of from) {
    if ((size += p.length) > limit) throw new AppError("invalid", "too long");
    parts.push(p);
  }
  return size ? JSON.parse(Buffer.concat(parts).toString("utf8")) : null;
}

type Reply = unknown | { stream: AsyncIterable<Buffer> | Readable };
/** `keyOf` gives the key of a device, null when it is unknown. `handle` gets only requests of devices that proved theirs. */
export async function listen(port: number, keyOf: (id: string) => Buffer | null, handle: (device: string, method: string, path: string[], req: IncomingMessage) => Promise<Reply>): Promise<{ port: number; close(): Promise<void>; drop(device: string): void }> {
  const devices = new WeakMap<object, string>(), sockets = new Set<import("node:tls").TLSSocket>();
  const server: Server = createServer({ ...TLS, handshakeTimeout: 10_000, pskCallback: (socket, id) => {
    const key = keyOf(id);
    if (key) devices.set(socket, id);
    return key as Buffer;
  } }, (req, res) => void answer(req, res));
  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const device = devices.get(req.socket);
    try {
      if (device === undefined || !keyOf(device)) throw new AppError("not-found", "unknown device");
      const reply = await handle(device, req.method ?? "", (req.url ?? "").split("/").slice(1).map(decodeURIComponent), req);
      const stream = (reply as { stream?: AsyncIterable<Buffer> } | null)?.stream;
      if (stream) await pipeline(stream, res);
      else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply ?? null));
    } catch (e) {
      if (res.headersSent) return void res.destroy(); // a cut answer is seen as cut
      const code = e instanceof AppError ? e.code : "invalid";
      if (!(e instanceof AppError)) console.error("link:", (e as Error).message);
      req.resume();
      res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ code }));
    }
  }
  server.maxConnections = 40;
  server.headersTimeout = 15_000;
  server.requestTimeout = 0; // a big profile over a slow network takes its time
  server.on("connection", (socket) => { if (!isPrivate(socket.remoteAddress)) socket.destroy(); });
  server.on("secureConnection", (s) => { sockets.add(s); if (devices.get(s) === "pair") s.setTimeout(15_000, () => s.destroy()); s.on("close", () => sockets.delete(s)); s.on("error", () => {}); });
  server.on("tlsClientError", () => {});
  await new Promise<void>((done, fail) => {
    server.once("error", (e: NodeJS.ErrnoException) => fail(e.code === "EADDRINUSE" || e.code === "EACCES" ? new AppError("port-busy", String(port)) : e));
    server.listen(port, () => done());
  });
  return {
    port: (server.address() as AddressInfo).port,
    drop(device) { for (const s of sockets) if (devices.get(s) === device) s.destroy(); },
    close: () => new Promise((done) => { server.close(() => done()); for (const s of sockets) s.destroy(); server.closeAllConnections(); }),
  };
}

export interface Peer { address: string; port: number; id: string; key: Buffer; agent?: Agent }
interface Ask { body?: unknown; stream?: AsyncIterable<Buffer>; size?: number; wait?: number; name?: string }

/** "offline": nobody answers there, or it is not the computer that has our key. */
export function call(peer: Peer, method: string, path: string, { body, stream, size, wait = 20_000, name }: Ask = {}): Promise<IncomingMessage> {
  return new Promise((done, fail) => {
    const offline = (e: Error) => fail(e instanceof AppError ? e : new AppError("offline", e.message));
    const req = httpsRequest({
      ...TLS, hostname: peer.address, port: peer.port, method, path, agent: peer.agent ?? false, timeout: wait, checkServerIdentity: () => undefined,
      pskCallback: () => ({ identity: peer.id, psk: peer.key }), headers: size === undefined ? {} : { "content-length": String(size), ...(name ? { "x-name": name } : {}) },
    } as RequestOptions, (res) => {
      if (res.statusCode === 200) return done(res);
      readJson(res, 10_000).then((e) => fail(new AppError((e?.code ?? "invalid") as ErrorCode, "the other computer refused")), offline);
    });
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", offline);
    if (stream) pipeline(stream, req).catch(offline);
    else req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
export const callJson = async (peer: Peer, method: string, path: string, ask?: Ask) => {
  const res = await call(peer, method, path, ask);
  return readJson(res).catch((e: Error) => { throw e instanceof AppError ? e : new AppError("offline", e.message); });
};

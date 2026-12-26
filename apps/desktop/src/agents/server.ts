import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { AppError } from "@browser-manager/core";
import { EXTENSION_ID } from "./extensionId.ts";
import { profileOf, same } from "./keys.ts";
import { answerMcp, type ToolAnswer } from "./mcp.ts";
import type { Queue } from "./queue.ts";
import { ToolError, type Tool } from "./tools.ts";

interface Options {
  port: number;
  key(): string;
  extensionSecret(): string;
  apiOn(): boolean;
  tools: Tool[];
  /** An agent ended its session. */
  bye(agent: string): void;
  queue: Queue;
  /** Gets one line per action, without any texts. */
  log(line: string): void;
  pollWait?: number;
}
export interface AgentServer { port: number; stop(): Promise<void> }

const SMALL = 1_000_000, PICTURE = 16_000_000;
class Refuse extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The only door for agents and for our extension. Open to this computer alone, and only with a key. */
export async function startAgentServer(o: Options): Promise<AgentServer> {
  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (!(e instanceof Refuse)) console.error("agents:", e);
      send(res, e instanceof Refuse ? e.status : 500, { ok: false, error: e instanceof Refuse ? e.message : "unexpected error" });
    });
  });
  server.requestTimeout = 60_000;
  const sessions = new Set<string>(); // given out since the start; a client with an older one is told to begin again

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url ?? "", { host = "", origin } = req.headers;
    const extension = path.startsWith("/extension/");
    // A web page can send requests to this computer, also under its own name pointed at 127.0.0.1. Both give it away here.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) throw new Refuse(403, "wrong host");
    if (origin !== undefined && !(extension && origin === `chrome-extension://${EXTENSION_ID}`)) throw new Refuse(403, "web pages are not allowed");
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    if (extension) {
      const profile = profileOf(o.extensionSecret(), token);
      if (profile === null) throw new Refuse(401, "wrong key");
      return forExtension(profile, path, req, res);
    }
    if (!same(token, o.key())) throw new Refuse(401, "wrong key");
    if (path === "/mcp") {
      const id = String(req.headers["mcp-session-id"] ?? ""), agent = `mcp ${id}`;
      if (req.method === "DELETE") {
        sessions.delete(id);
        o.bye(agent);
        return send(res, 200, {});
      }
      if (req.method !== "POST") throw new Refuse(405, "use POST");
      const given = await body(req, SMALL, true), list = Array.isArray(given) ? given : [given];
      if (!list.length || list.length > 50) throw new Refuse(400, "from 1 to 50 messages are expected");
      if (list.some((m) => m?.method === "tools/call") && !sessions.has(id)) throw new Refuse(id ? 404 : 400, "call initialize first and send its mcp-session-id");
      const replies: object[] = [];
      for (const message of list) {
        const { reply, session } = await answerMcp(message ?? {}, o.tools, (name, args) => use(name, args, agent));
        if (session) {
          sessions.add(session);
          res.setHeader("mcp-session-id", session);
        }
        if (reply) replies.push(reply);
      }
      return send(res, replies.length ? 200 : 202, Array.isArray(given) && replies.length ? replies : replies[0] ?? null);
    }
    if (path.startsWith("/api/") && o.apiOn()) {
      if (req.method !== "POST") throw new Refuse(405, "use POST");
      const args = await body(req, SMALL);
      const answer = await use(path.slice(5), args, `api ${req.headers["x-agent-name"] ?? ""}`);
      if (answer) return send(res, 200, answer);
    }
    throw new Refuse(404, "not found");
  }

  async function forExtension(profile: number, path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST") throw new Refuse(405, "use POST");
    if (path === "/extension/hello") return send(res, 200, { ok: true });
    if (path === "/extension/poll") {
      const cut = new AbortController();
      res.on("close", () => cut.abort());
      return send(res, 200, { command: await o.queue.poll(profile, o.pollWait ?? 20_000, cut.signal) });
    }
    if (path === "/extension/result") {
      const { id, ok, data, error } = await body(req, PICTURE);
      o.queue.result(profile, id, ok === true, ok === true ? data : error);
      return send(res, 200, { ok: true });
    }
    throw new Refuse(404, "not found");
  }

  async function use(name: string, args: unknown, agent: string): Promise<ToolAnswer | null> {
    const tool = o.tools.find((t) => t.name === name);
    if (!tool) return null;
    const given = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
    let answer: ToolAnswer;
    let short = "ok";
    try {
      answer = { ok: true, result: await tool.run(given, agent) };
    } catch (e) {
      const known = e instanceof ToolError ? e.message : e instanceof AppError ? `${e.code}: ${e.message}` : null;
      if (known === null) console.error("agents:", name, e);
      answer = { ok: false, error: known ?? "unexpected error" };
      short = e instanceof AppError ? e.code : "refused";
    }
    const profile = given.id ?? given.profile_id;
    o.log([new Date().toISOString(), name, ...(Number.isSafeInteger(profile) ? [profile] : []), short].join(" "));
    return answer;
  }

  await new Promise<void>((done, fail) => {
    server.once("error", (e: NodeJS.ErrnoException) => fail(new AppError("port-busy", e.code)));
    server.listen(o.port, "127.0.0.1", done);
  });
  return {
    port: (server.address() as AddressInfo).port,
    stop: () => new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}

function send(res: ServerResponse, status: number, value: object | null): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(value ? JSON.stringify(value) : undefined);
}

function body(req: IncomingMessage, limit: number, lists = false): Promise<Record<string, any>> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size <= limit) parts.push(part);
      else if (parts.length) {
        parts.length = 0;
        fail(new Refuse(413, "too large"));
      }
    });
    req.on("error", fail);
    req.on("end", () => {
      try {
        const value = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
        if (!value || typeof value !== "object" || (Array.isArray(value) && !lists)) throw new Error();
        done(value);
      } catch {
        fail(new Refuse(400, "a JSON object is expected"));
      }
    });
  });
}

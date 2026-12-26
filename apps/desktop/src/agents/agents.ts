import { appendFileSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { AppError, type AgentsChange, type AgentsState, type Api, type Desktop, type ErrorCode } from "@browser-manager/core";
import type { SafeStorage } from "../vault.ts";
import { extensionToken, openAgentKeys } from "./keys.ts";
import { createQueue } from "./queue.ts";
import { startAgentServer, type AgentServer } from "./server.ts";
import { createLeases, createTools, ToolError } from "./tools.ts";

const PORTS = Array.from({ length: 10 }, (_, i) => 17840 + i);
const LOG_LIMIT = 1_000_000;

interface Deps {
  api: Api;
  desktop: Pick<Desktop, "openProfile" | "closeProfile" | "running">;
  dir: string;
  safe: SafeStorage;
  ports?: number[];
  /** The program waits for the main password. */
}

/** The switch for AI agents. Off: no port is open and no key exists. */
export function createAgents({ api, desktop, dir, safe, ports = PORTS }: Deps) {
  const keys = openAgentKeys(dir, safe), queue = createQueue(), leases = createLeases();
  const now = { on: false, extension: true, api: false };
  let server: AgentServer | null = null, error: ErrorCode | null = null;
  const tools = createTools({ leases, api, desktop, queue, extensionOn: () => now.extension }).map((tool) => ({
    ...tool,
    async run(args: Record<string, unknown>, agent: string) {
      return tool.run(args, agent);
    },
  }));

  function log(line: string): void {
    const file = join(dir, "agents.log");
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_LIMIT) renameSync(file, `${file}.old`);
      appendFileSync(file, `${line}\n`);
    } catch {
      // The log is a help, not a reason to stop.
    }
  }

  async function listen(candidates: number[]): Promise<void> {
    error = null;
    for (const port of candidates) {
      try {
        server = await startAgentServer({ port, key: keys.key, extensionSecret: keys.extension, apiOn: () => now.api, tools, bye: leases.release, queue, log });
        return;
      } catch (e) {
        error = e instanceof AppError ? e.code : "port-busy";
      }
    }
  }
  async function stop(): Promise<void> {
    const old = server;
    server = null;
    await old?.stop();
  }
  const state = (): AgentsState => ({ ...now, port: server?.port ?? null, error: server ? null : error, kept: leases.kept() });
  /** One change after another: two quick presses must not start two servers. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };

  return {
    state,
    /** Tells which profiles are open now. */
    running: leases.closed,
    start: () => inTurn(async () => {
      const s = await api.settings();
      Object.assign(now, { on: s.agents === true, extension: s.agentsExtension !== false, api: s.agentsApi === true });
      // The chosen port stays: agents were told this address.
      if (now.on) await listen([Number(s.agentsPort) || ports[0]!]);
    }),
    set: (change: AgentsChange) => inTurn(async () => {
      if (change?.free === true) leases.clear();
      for (const key of ["on", "extension", "api"] as const) if (typeof change?.[key] === "boolean") now[key] = change[key];
      if (now.on && !server) {
        const chosen = Number((await api.settings()).agentsPort) || 0;
        await listen([...new Set([...(chosen ? [chosen] : []), ...ports])]);
        if (!server) now.on = false;
      }
      if (!now.on) {
        await stop();
        if (change.on === false) error = null;
      }
      const port = (server as AgentServer | null)?.port;
      await api.updateSettings({ agents: now.on, agentsExtension: now.extension, agentsApi: now.api, ...(port && { agentsPort: port }) });
      return state();
    }),
    stop: () => inTurn(stop),
    key: keys.key,
    newKey: keys.renew,
    secret: keys.extension,
    token: (profile: number) => extensionToken(keys.extension(), profile),
    /** Ready to paste into the settings of an agent. */
    setup: () => JSON.stringify({
      mcpServers: { "browser-manager": { type: "http", url: `http://127.0.0.1:${server?.port ?? ports[0]}/mcp`, headers: { Authorization: `Bearer ${keys.key()}` } } },
    }, null, 2),
  };
}
export type Agents = ReturnType<typeof createAgents>;

import { request } from "node:http";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppError, createLocalApi, openStore, type Api, type RunningProfile } from "@browser-manager/core";
import { randomBytes } from "node:crypto";
import { EXTENSION_ID } from "../src/agents/extensionId.ts";
import { extensionToken } from "../src/agents/keys.ts";
import { createQueue } from "../src/agents/queue.ts";
import { startAgentServer, type AgentServer } from "../src/agents/server.ts";
import { createLeases, createTools, type Tool } from "../src/agents/tools.ts";

const KEY = "owner-key-for-tests", SECRET = "extension-secret-for-tests";
let api: Api, server: AgentServer, tools: Tool[], running: RunningProfile[], apiOn: boolean, log: string[];
let leases: ReturnType<typeof createLeases>;
let anna: number, bob: number, mail: string, opening: (id: number) => Promise<void>;

beforeEach(async () => {
  api = createLocalApi(openStore(":memory:"), randomBytes(32));
  mail = (await api.createCategory({ name: "Mail" })).id;
  anna = (await api.createProfile({ workspaceId: 1, email: "anna@example.com", note: "general note", categoryIds: [mail] })).id;
  bob = (await api.createProfile({ workspaceId: 1, email: "bob@example.com" })).id;
  await api.setCategoryNote(anna, mail, "note for mail");
  await api.saveCred({ profileId: anna, categoryId: null, label: "vault-label", fields: [{ name: "vault-field", value: "vault-secret", secret: true }] });
  running = []; apiOn = true; log = [];
  opening = async (id) => void (running = [...running, { id, state: "open" }]);
  const queue = createQueue();
  const desktop = {
    openProfile: vi.fn((id: number) => opening(id)),
    closeProfile: vi.fn(async (id: number) => void (running = running.filter((r) => r.id !== id))),
    running: async () => running,
  };
  leases = createLeases();
  tools = createTools({ leases, api, desktop, queue, extensionOn: () => true, connectWait: 1500 });
  server = await startAgentServer({ bye: leases.release, port: 0, key: () => KEY, extensionSecret: () => SECRET, apiOn: () => apiOn, tools, queue, pollWait: 300, log: (line) => log.push(line) });
});
afterEach(() => server.stop());

type Reply = { status: number; body: any; headers: Record<string, unknown> };
/** Plain requests: fetch does not let a test set Host or Origin. */
const call = (path: string, body: unknown = {}, headers: Record<string, string> = {}, method = "POST") => new Promise<Reply>((done, fail) => {
  const req = request({ host: "127.0.0.1", port: server.port, path, method, headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, ...headers } }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d));
    res.on("end", () => done({ status: res.statusCode!, headers: res.headers, body: text ? JSON.parse(text) : null }));
  });
  req.on("error", fail);
  req.end(typeof body === "string" ? body : JSON.stringify(body));
});
const tool = (name: string, args: object = {}, headers = {}) => call(`/api/${name}`, args, headers);
const asExtension = (id: number) => ({ authorization: `Bearer ${extensionToken(SECRET, id)}`, origin: `chrome-extension://${EXTENSION_ID}` });
/** Behaves like the extension in one profile. */
function extension(id: number, answer: (action: string, params: any) => object) {
  let on = true;
  const loop = (async () => {
    while (on) {
      const { body } = await call("/extension/poll", {}, asExtension(id));
      if (body?.command) await call("/extension/result", { id: body.command.id, ok: true, data: answer(body.command.action, body.command.params) }, asExtension(id));
    }
  })().catch(() => {});
  return () => ((on = false), loop); // its last request must end, or it would take the next command
}

test.each([
  ["no key", { authorization: "" }, 401],
  ["a wrong key", { authorization: "Bearer owner-key-for-testX" }, 401],
  ["the key of an extension", { authorization: `Bearer ${extensionToken(SECRET, 1)}` }, 401],
  ["a web page", { origin: "https://example.com" }, 403],
  ["a page opened from a file", { origin: "null" }, 403],
  ["another extension", { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" }, 403],
  ["a name that a web page pointed at this computer", { host: "evil.example.com" }, 403],
])("refuses %s", async (_, headers, status) => {
  for (const path of ["/mcp", "/api/profiles_list"]) expect((await call(path, {}, headers as Record<string, string>)).status).toBe(status);
});

test("gives web pages no permission to read answers", async () => {
  const { headers, status } = await call("/api/profiles_list", "", { origin: "https://example.com" }, "OPTIONS");
  expect(status).toBe(403);
  expect(Object.keys(headers).filter((h) => h.startsWith("access-control"))).toEqual([]);
});

test("the extension of one profile gets only its own commands and nothing else", async () => {
  running = [{ id: anna, state: "open" }, { id: bob, state: "open" }];
  const stop = extension(anna, () => ({ tabs: [] }));
  await vi.waitFor(async () => expect((await tool("tabs_list", { id: anna })).body.ok).toBe(true));
  await stop();
  const waiting = tool("tabs_list", { id: anna });
  expect((await call("/extension/poll", {}, asExtension(bob))).body).toEqual({ command: null });
  expect((await call("/extension/poll", {}, { ...asExtension(bob), authorization: `Bearer ${anna}.${extensionToken(SECRET, bob).split(".")[1]}` })).status).toBe(401);
  let mine: any = null;
  while (!mine) mine = (await call("/extension/poll", {}, asExtension(anna))).body.command;
  await call("/extension/result", { id: mine.id, ok: true, data: { forged: true } }, asExtension(bob));
  await call("/extension/result", { id: mine.id, ok: true, data: { tabs: ["real"] } }, asExtension(anna));
  expect((await waiting).body.result).toEqual({ tabs: ["real"] });
  expect((await call("/extension/poll", {}, {})).status).toBe(401);
});

test("the switch for own programs closes the API but not MCP", async () => {
  apiOn = false;
  expect((await tool("profiles_list")).status).toBe(404);
  expect((await call("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" })).body).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
});

test("refuses broken and huge requests", async () => {
  expect((await call("/api/profiles_list", "{")).status).toBe(400);
  expect((await call("/api/profiles_list", "[]")).status).toBe(400);
  expect((await call("/api/profiles_list", JSON.stringify({ a: "x".repeat(1_100_000) }))).status).toBe(413);
  expect((await tool("nope")).status).toBe(404);
  expect((await tool("constructor")).status).toBe(404);
});

test("says that the port is taken", async () => {
  await expect(startAgentServer({ bye() {}, port: server.port, key: () => KEY, extensionSecret: () => SECRET, apiOn: () => true, tools, queue: createQueue(), log() {} })).rejects.toMatchObject({ code: "port-busy" });
});

test("speaks MCP", async () => {
  const hello = await call("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "browser-manager" } });
  const session = { "mcp-session-id": String(hello.headers["mcp-session-id"]) };
  expect((await call("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, session)).status).toBe(202);
  const { tools: list } = (await call("/mcp", { jsonrpc: "2.0", id: "a", method: "tools/list" }, session)).body.result;
  expect(list.map((x: Tool) => x.name)).toEqual(expect.arrayContaining(["profiles_list", "profile_open", "notes_create", "page_click"]));
  expect(list[0]).toEqual({ name: expect.any(String), description: expect.any(String), inputSchema: expect.objectContaining({ type: "object" }) });
  const answer = await call("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "profiles_list", arguments: {} } }, session);
  expect(JSON.parse(answer.body.result.content[0].text).profiles).toHaveLength(2);
  const bad = await call("/mcp", { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "profile_open", arguments: { id: "x" } } }, session);
  expect(bad.body.result).toMatchObject({ isError: true });
  expect((await call("/mcp", { jsonrpc: "2.0", id: 5, method: "nope" })).body.error.code).toBe(-32601);
  expect((await call("/mcp", "", {}, "GET")).status).toBe(405);
});

test("no tool ever gives out a password, its name or its label", async () => {
  running = [{ id: anna, state: "open" }];
  const stop = extension(anna, () => ({ text: "code 123456", tabs: [], image: "AAAA", type: "image/jpeg" }));
  const args = { id: anna, profile_id: anna, site: mail, title: "t", note: "n", url: "https://example.com", tab: 1, ref: 1, text: "x", key: "Enter", confirm: true };
  let all = "";
  for (const { name } of tools.filter((x) => x.name !== "profile_close")) all += JSON.stringify((await tool(name, args)).body);
  stop();
  expect(all).toContain("anna@example.com");
  expect(all).not.toMatch(/vault-/);
  expect(tools.map((x) => x.name).join()).not.toMatch(/pass|cred|secret/);
});

test("opens a profile, keeps it for this agent and lets go", async () => {
  const stop = extension(anna, () => ({ text: "Your code is 482913, not 1234567" }));
  const me = { "x-agent-name": "one" }, other = { "x-agent-name": "two" };
  expect((await tool("profile_open", { id: anna }, me)).body.result).toEqual({ open: true, connected: true });
  expect((await tool("profile_open", { id: anna }, other)).body).toMatchObject({ ok: false, error: expect.stringContaining("another agent") });
  expect((await tool("page_snapshot", { id: anna }, other)).body.ok).toBe(false);
  expect((await tool("mail_code", { id: anna }, me)).body.result).toEqual({ codes: ["482913"] });
  await tool("profile_release", { id: anna }, me);
  expect((await tool("page_snapshot", { id: anna }, other)).body.ok).toBe(true);
  stop();
});

test("explains what is missing for work in pages", async () => {
  expect((await tool("page_text", { id: anna })).status).toBe(404); // the name is profile_page_text
  expect((await tool("profile_page_text", { id: anna })).body.error).toMatch(/not open/);
  running = [{ id: anna, state: "open" }];
  expect((await tool("profile_page_text", { id: anna })).body.error).toMatch(/close and open/);
  expect((await tool("tabs_open", { id: anna, url: "file:///C:/Windows/win.ini" })).body.error).toMatch(/http/);
  expect((await tool("page_navigate", { id: anna, url: "javascript:alert(1)" })).body.error).toMatch(/http/);
});

test("works with notes and never empties one by accident", async () => {
  const { id } = (await tool("notes_create", { title: "Plan", body: "text", color: "red" })).body.result;
  await tool("notes_update", { id, pinned: true });
  expect((await tool("notes_list")).body.result.notes).toMatchObject([{ id, title: "Plan", body: "text", color: "red", pinned: true }]);
  expect((await tool("notes_delete", { id })).body.ok).toBe(false);
  await tool("notes_delete", { id, confirm: true });
  expect((await tool("notes_list")).body.result.notes).toEqual([]);
  expect((await tool("sitenote_get", { profile_id: anna, site: "mail" })).body.result).toEqual({ note: "note for mail" });
  expect((await tool("sitenote_put", { profile_id: anna, site: mail, note: "" })).body.error).toMatch(/confirm_clear/);
  expect((await api.categoryView(mail))[0]!.note).toBe("note for mail");
});

test("keeps a log without texts", async () => {
  await tool("notes_create", { title: "private title", body: "private body" });
  await tool("profile_close", { id: 999 });
  expect(log).toHaveLength(2);
  expect(log[0]).toMatch(/notes_create ok$/);
  expect(log[1]).toMatch(/profile_close 999 /);
  expect(log.join()).not.toContain("private");
});

test("an error inside is not shown to the agent", async () => {
  vi.spyOn(api, "notes").mockRejectedValue(new Error("C:\\secret\\path"));
  expect(JSON.stringify((await tool("notes_list")).body)).not.toContain("secret");
  vi.spyOn(api, "notes").mockRejectedValue(new AppError("not-found", "workspace"));
  expect((await tool("notes_list")).body.error).toBe("not-found: workspace");
});

test("work in a page does not shorten the time an agent asked for, and a closed profile is free again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const stop = extension(anna, () => ({ tabs: [] })), me = { "x-agent-name": "one" }, other = { "x-agent-name": "two" };
    await tool("profile_open", { id: anna, minutes: 200 }, me);
    await tool("tabs_list", { id: anna }, me);
    vi.setSystemTime(Date.now() + 60 * 60_000);
    expect((await tool("tabs_list", { id: anna }, other)).body.error).toMatch(/another agent/);
    leases.closed([anna]);
    leases.closed([]); // the person closed the window
    expect((await tool("profile_lease", { id: anna }, other)).body.ok).toBe(true);
    await stop();
  } finally {
    vi.useRealTimers();
  }
});

test("an agent that says goodbye lets go of its profiles", async () => {
  const hello = async () => String((await call("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).headers["mcp-session-id"]);
  const keep = async (session: string) => (await call("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "profile_lease", arguments: { id: anna } } }, { "mcp-session-id": session })).body.result.isError;
  const a = await hello(), b = await hello();
  expect([await keep(a), await keep(b)]).toEqual([undefined, true]);
  await call("/mcp", "", { "mcp-session-id": a }, "DELETE");
  expect(await keep(b)).toBe(undefined);
});

test("replacing the note of a profile in a category gives the previous text back", async () => {
  expect((await tool("sitenote_put", { profile_id: anna, site: mail, note: "new" })).body.result).toEqual({ saved: true, previous: "note for mail" });
  expect(tools.find((x) => x.name === "sitenote_put")!.description).not.toMatch(/versions/i);
});

test("a profile that did not open is free for others at once, and the time asked for before stays", async () => {
  const me = { "x-agent-name": "one" }, other = { "x-agent-name": "two" };
  opening = async () => { throw new AppError("chrome-failed"); };
  expect((await tool("profile_open", { id: anna, minutes: 240 }, me)).body.error).toMatch(/chrome-failed/);
  expect((await tool("profile_lease", { id: anna }, other)).body.ok).toBe(true);
  expect((await tool("profile_open", { id: anna }, other)).body.ok).toBe(false);
  expect((await tool("profile_lease", { id: anna }, me)).body.error).toMatch(/another agent/);
});

test("a person can free the profiles that agents keep", async () => {
  await tool("profile_lease", { id: anna }, { "x-agent-name": "one" });
  expect(leases.kept()).toEqual([anna]);
  leases.clear();
  expect(leases.kept()).toEqual([]);
  expect((await tool("profile_lease", { id: anna }, { "x-agent-name": "two" })).body.ok).toBe(true);
});

const lease = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sites_list", arguments: {} } };
test("work through MCP needs a session that was given out here", async () => {
  expect((await call("/mcp", lease)).status).toBe(400);
  expect((await call("/mcp", lease, { "mcp-session-id": "made-up" })).status).toBe(404);
  const session = String((await call("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).headers["mcp-session-id"]);
  expect((await call("/mcp", lease, { "mcp-session-id": session })).status).toBe(200);
  await call("/mcp", "", { "mcp-session-id": session }, "DELETE");
  expect((await call("/mcp", lease, { "mcp-session-id": session })).status).toBe(404);
});

test("a client of the older protocol may send several messages together", async () => {
  const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });
  expect((await call("/mcp", [ping(1), { jsonrpc: "2.0", method: "notifications/initialized" }, ping(2)])).body).toEqual([1, 2].map((id) => ({ jsonrpc: "2.0", id, result: {} })));
  expect((await call("/mcp", [{ jsonrpc: "2.0", method: "notifications/initialized" }])).status).toBe(202);
  expect((await call("/mcp", [])).status).toBe(400);
});

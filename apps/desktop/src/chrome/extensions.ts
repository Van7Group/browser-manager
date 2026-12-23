import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** By hand: the program may be packed into one file, where whole folders cannot be copied. */
function copyFolder(from: string, to: string): void {
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyFolder(join(from, e.name), join(to, e.name));
    else {
      mkdirSync(to, { recursive: true });
      writeFileSync(join(to, e.name), readFileSync(join(from, e.name)));
    }
  }
}

/** Copies of extensions in the data folder: Chrome reads them while it works, also after this program is closed. */
export function createExtras({ dir, agentSource, blockerSource }: { dir: string; agentSource: string; blockerSource: string }) {
  const root = join(dir, "extensions");
  return {
    agent(profile: number, port: number, token: string): string {
      const to = join(root, `agent-${profile}`);
      copyFolder(agentSource, to);
      writeFileSync(join(to, "config.js"), `export const PORT = ${port};\nexport const TOKEN = ${JSON.stringify(token)};\n`);
      return to;
    },
    hasBlocker: () => existsSync(join(blockerSource, "manifest.json")),
    /** Null: this copy of the program was built without it. */
    blocker(): string | null {
      if (!existsSync(join(blockerSource, "manifest.json"))) return null;
      const { version } = JSON.parse(readFileSync(join(blockerSource, "manifest.json"), "utf8"));
      const to = join(root, `blocker-${String(version).replace(/[^\w.]/g, "")}`);
      if (existsSync(to)) return to;
      rmSync(`${to}.part`, { recursive: true, force: true });
      copyFolder(blockerSource, `${to}.part`);
      renameSync(`${to}.part`, to); // a copy that was cut off is never used
      return to;
    },
  };
}

export const PORT_FILE = "DevToolsActivePort";
/** Chrome forgets extensions loaded this way when it closes, so they are given to it at every start. */
export async function loadExtensions(profileDir: string, folders: string[], limit = 20_000): Promise<void> {
  const file = join(profileDir, PORT_FILE), end = Date.now() + limit;
  for (;;) {
    try {
      const [port, path] = readFileSync(file, "utf8").trim().split("\n");
      if (!path) throw new Error("the port is not written yet");
      return await give(`ws://127.0.0.1:${Number(port)}${path.trim()}`, folders);
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
}

async function give(url: string, folders: string[]): Promise<void> {
  const ws = new WebSocket(url);
  try {
    await new Promise<void>((done, fail) => {
      ws.onopen = () => done();
      ws.onerror = () => fail(new Error("Chrome did not let in"));
    });
    const answers = new Map<number, (m: { error?: { message: string } }) => void>();
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(String(data));
      answers.get(m.id)?.(m);
    };
    await Promise.all(folders.map((path, id) => new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("Chrome did not answer")), 90_000);
      answers.set(id, ({ error }) => {
        clearTimeout(timer);
        if (error) fail(new Error(error.message));
        else done();
      });
      ws.send(JSON.stringify({ id, method: "Extensions.loadUnpacked", params: { path } }));
    })));
  } finally {
    ws.close();
  }
}

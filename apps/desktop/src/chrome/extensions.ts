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

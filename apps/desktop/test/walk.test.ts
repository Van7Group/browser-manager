import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { walk } from "../src/walk.ts";

const root = mkdtempSync(join(tmpdir(), "bm-walk-"));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const names = async (list: AsyncIterable<string>) => { const out: string[] = []; for await (const x of list) out.push(x); return out.sort(); };
function fill(): void {
  for (const f of ["a.txt", "one/b.txt", "gone/c.txt", "two/deep/d.txt"]) { mkdirSync(join(root, f, ".."), { recursive: true }); writeFileSync(join(root, f), "x"); }
}

test("a folder that Chrome removes meanwhile costs only itself", async () => {
  fill();
  const read = (async (dir: string, o: { withFileTypes: true }) => { if (dir.endsWith("gone")) rmSync(dir, { recursive: true }); return readdir(dir, o); }) as typeof readdir;
  expect(await names(walk(root, read))).toEqual(["a.txt", "one/b.txt", "two/deep/d.txt"]);
});

test("an absent root and any other trouble are not hidden", async () => {
  await expect(names(walk(join(root, "nothing")))).rejects.toMatchObject({ code: "ENOENT" });
  fill();
  const read = (async (dir: string, o: { withFileTypes: true }) => { if (dir.endsWith("one")) throw Object.assign(new Error("no"), { code: "EACCES" }); return readdir(dir, o); }) as typeof readdir;
  await expect(names(walk(root, read))).rejects.toMatchObject({ code: "EACCES" });
});

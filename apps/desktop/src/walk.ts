import { readdir } from "node:fs/promises";
import { join } from "node:path";

/** Files below a folder as "a/b.txt". Chrome removes its temporary folders at any moment: a vanished one is skipped, the rest is not lost with it. */
export async function* walk(root: string, read: typeof readdir = readdir, at = ""): AsyncGenerator<string> {
  const list = await read(join(root, at), { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (at && e.code === "ENOENT") return [];
    throw e;
  });
  for (const e of list) {
    const name = at ? `${at}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(root, read, name);
    else if (e.isFile()) yield name;
  }
}

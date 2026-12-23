import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const LIMIT = 256 * 1024;

/** The Google picture that Chrome keeps in the folder of a signed-in profile. */
export async function readAvatars(dir: string): Promise<Record<number, string>> {
  const ids = (await readdir(dir).catch(() => [])).filter((name) => /^\d+$/.test(name));
  const found = await Promise.all(ids.map(async (id) => {
    const file = join(dir, id, "Default", "Google Profile Picture.png");
    try {
      if ((await stat(file)).size > LIMIT) return [];
      return [[id, `data:image/png;base64,${(await readFile(file)).toString("base64")}`]];
    } catch {
      return [];
    }
  }));
  return Object.fromEntries(found.flat());
}

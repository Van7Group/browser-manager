import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Shows the address in the profile button of Chrome. Only while this Chrome is closed. */
export function setProfileName(dir: string, name: string): void {
  const folder = join(dir, "Default"), file = join(folder, "Preferences");
  let text = "{}";
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return;
  }
  let prefs: { profile?: { name?: string } };
  try {
    prefs = JSON.parse(text);
  } catch {
    return; // Chrome repairs its own file better than we would
  }
  if (prefs.profile?.name === name) return;
  prefs.profile = { ...prefs.profile, name };
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${file}.bm`, JSON.stringify(prefs));
  renameSync(`${file}.bm`, file);
}

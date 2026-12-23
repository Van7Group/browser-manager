import { existsSync } from "node:fs";
import { join } from "node:path";

export function findChrome(env = process.env): string | null {
  const places = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((p) => p !== undefined);
  return places.map((p) => join(p, "Google", "Chrome", "Application", "chrome.exe")).find((p) => existsSync(p)) ?? null;
}

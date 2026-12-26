import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function findChrome(env = process.env, ask: () => string | null = askWindows): string | null {
  const places = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((p) => p !== undefined);
  const usual = places.map((p) => join(p, "Google", "Chrome", "Application", "chrome.exe")).find((p) => existsSync(p));
  if (usual) return usual;
  const said = ask();
  return said && existsSync(said) ? said : null;
}

/** The place that installers of programs write down for the "Run" window. */
function askWindows(): string | null {
  const reg = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  for (const root of ["HKCU", "HKLM"]) {
    try {
      const text = execFileSync(reg, ["query", `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`, "/ve"], { encoding: "utf8", windowsHide: true, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
      const path = /REG_(?:EXPAND_)?SZ\s+"?([^"\r\n]+?\.exe)"?\s*$/im.exec(text)?.[1];
      if (path) return path;
    } catch {
      // There is no such record.
    }
  }
  return null;
}

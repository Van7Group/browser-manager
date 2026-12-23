// Looks for old names, private addresses, personal data and keys in everything that would be published.
// node scripts/check-clean.mjs [folder]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const RULES = [
  ["old name", /va[n]7(?!Group\/browser-manager)/gi],
  ["private network address", /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g],
  ["email", /[\w.+-]+@(?!(?:[\w-]+\.)*example\.com\b)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi],
  ["personal path", /\b[a-z]:[\\/]+users[\\/]+(?!<)[^\\/\s"'`]+|\b[f]:[\\/]{1,2}[\w<]/gi],
  ["key", /\b(?:gh[pousr]_|github_pat_)\w{16,}|\bsk-[\w-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY/g],
];

/** Everything git would take from the folder, without what it ignores. */
export function findings(folder) {
  const names = execFileSync("git", ["-C", folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
  const found = [];
  for (const name of new Set(names)) {
    let data;
    try {
      data = readFileSync(join(folder, name));
    } catch {
      continue; // deleted, but not committed yet
    }
    const lines = data.includes(0) ? [] : data.toString("utf8").split("\n");
    for (const [what, rule] of RULES) {
      if (what === "email" && name === "package-lock.json") continue; // written by the authors of the packages
      if (name.match(rule)) found.push(`${name}: ${what} in the file name`);
      lines.forEach((line, i) => {
        for (const m of line.matchAll(rule)) found.push(`${name}:${i + 1}: ${what}${what === "key" ? "" : ` ${m[0]}`}`);
      });
    }
  }
  return found;
}

if (import.meta.main) {
  const found = findings(resolve(process.argv[2] ?? join(import.meta.dirname, "..")));
  console.log(found.length ? found.join("\n") : "clean");
  process.exitCode = found.length ? 1 : 0;
}

import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("the sums of both programs are published, the signed description stays about the installer", () => {
  const top = mkdtempSync(join(tmpdir(), "bm-sign-")), desktop = join(top, "apps/desktop"), out = join(desktop, "release");
  try {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    mkdirSync(out, { recursive: true });
    mkdirSync(join(top, "scripts"));
    cpSync(join(import.meta.dirname, "release-sign.mjs"), join(top, "scripts/release-sign.mjs"));
    writeFileSync(join(desktop, "package.json"), '{"version":"0.2.0"}');
    writeFileSync(join(desktop, "update.json"), JSON.stringify({ publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") }));
    writeFileSync(join(top, "key"), privateKey.export({ type: "pkcs8", format: "pem" }));
    for (const name of ["Setup-0.2.0", "Portable-0.2.0", "Portable-0.1.0"]) writeFileSync(join(out, `BrowserManager-${name}.exe`), name);
    const sign = () => execFileSync(process.execPath, [join(top, "scripts/release-sign.mjs"), join(out, "BrowserManager-Setup-0.2.0.exe"), join(top, "key")], { stdio: "pipe" });
    sign();
    const sum = (text: string) => createHash("sha256").update(text).digest("hex");
    expect(readFileSync(join(out, "SHA256SUMS.txt"), "utf8")).toBe(`${sum("Portable-0.2.0")}  BrowserManager-Portable-0.2.0.exe\n${sum("Setup-0.2.0")}  BrowserManager-Setup-0.2.0.exe\n`);
    expect(JSON.parse(readFileSync(join(out, "latest.json"), "utf8"))).toEqual({ v: 1, version: "0.2.0", notes: "", file: "BrowserManager-Setup-0.2.0.exe", size: 11, sha256: sum("Setup-0.2.0") });
    rmSync(join(out, "BrowserManager-Portable-0.2.0.exe"));
    expect(sign).toThrow(/Portable/);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

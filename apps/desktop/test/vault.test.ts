import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { KEY_FILE, openVault, type SafeStorage } from "../src/vault.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "bm-vault-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Stands in for Windows: reversible, and refuses what it did not make.
const safe = (available = true): SafeStorage => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`win:${s.split("").reverse().join("")}`),
  decryptString: (b) => {
    const s = b.toString();
    if (!s.startsWith("win:")) throw new Error("cannot decrypt");
    return s.slice(4).split("").reverse().join("");
  },
});

const onDisk = () => writeFileSync(join(dir, "Local State"), JSON.stringify({ os_crypt: { encrypted_key: "made by Windows" } }));
const load = async () => {
  onDisk();
  const vault = openVault(dir, safe());
  await vault.ready;
  return vault.key;
};

test("a new key is used only after the Windows part of it is safely on the disk", async () => {
  const vault = openVault(dir, safe(), 5);
  let ready = false;
  void vault.ready.then(() => (ready = true));
  for (const half of [null, "", "{ broken", "{}"]) {
    if (half !== null) writeFileSync(join(dir, "Local State"), half);
    await new Promise((done) => setTimeout(done, 25));
    expect([ready, existsSync(join(dir, KEY_FILE))]).toEqual([false, false]);
  }
  onDisk();
  await vault.ready;
  expect(openVault(dir, safe()).key.equals(vault.key)).toBe(true);
});

test("gives up with an explanation when that part never appears", async () => {
  await expect(openVault(dir, safe(), 1, 20).ready).rejects.toMatchObject({ code: "secrets-locked" });
  expect(existsSync(join(dir, KEY_FILE))).toBe(false);
});

test("creates the key once and reads the same one later", async () => {
  const key = await load();
  expect(key).toHaveLength(32);
  expect((await load()).equals(key)).toBe(true);
  expect(readdirSync(dir).sort()).toEqual(["Local State", KEY_FILE]);
});

test("does not keep the key in the open", async () => {
  const key = await load();
  const file = readFileSync(join(dir, KEY_FILE));
  expect(file.includes(key)).toBe(false);
  expect(file.toString()).not.toContain(key.toString("base64"));
});

test.each([["garbage", "garbage"], ["an empty file", ""], ["a key of wrong length", safe().encryptString("c2hvcnQ=").toString()]])("reports %s and leaves it alone", (_, content) => {
  writeFileSync(join(dir, KEY_FILE), content);
  expect(() => openVault(dir, safe())).toThrow(expect.objectContaining({ code: "secrets-locked" }));
  expect(readFileSync(join(dir, KEY_FILE), "utf8")).toBe(content);
});

test("writes nothing when Windows cannot encrypt", () => {
  expect(() => openVault(dir, safe(false))).toThrow(expect.objectContaining({ code: "secrets-locked" }));
  expect(existsSync(join(dir, KEY_FILE))).toBe(false);
});

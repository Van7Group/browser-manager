import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { copyStore, openStore, SCHEMA_VERSION } from "../src/store.ts";
import { codeOf, tempDir, tempStore } from "./helpers.ts";

const version = (db: DatabaseSync) => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

test("creates a database with one workspace", () => {
  const { db } = tempStore();
  expect(version(db)).toBe(SCHEMA_VERSION);
  expect(db.prepare("SELECT name FROM workspaces").all()).toEqual([{ name: "My PC" }]);
});

test("does not add the first workspace again on reopening", () => {
  const dir = tempDir();
  tempStore(dir).close();
  expect(tempStore(dir).db.prepare("SELECT count(*) n FROM workspaces").get()).toEqual({ n: 1 });
});

test("refuses a database from a newer program and leaves the file as it was", () => {
  const file = join(tempDir(), "data.db");
  const raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE future(x); PRAGMA user_version = 99");
  raw.close();
  const before = readFileSync(file);
  expect(codeOf(() => openStore(file))).toBe("newer-data");
  expect(readFileSync(file).equals(before)).toBe(true);
});

test("keeps a readable copy before upgrading an older database", () => {
  const dir = tempDir();
  const file = join(dir, "data.db");
  const raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE early(x); INSERT INTO early VALUES (7)");
  raw.close();
  tempStore(dir);
  const copy = new DatabaseSync(`${file}.v0.bak`, { readOnly: true });
  expect(copy.prepare("SELECT x FROM early").all()).toEqual([{ x: 7 }]);
  copy.close();
});

test("does not make a copy for a brand new database", () => {
  const dir = tempDir();
  tempStore(dir);
  expect(existsSync(join(dir, "data.db.v0.bak"))).toBe(false);
});

test("keeps every finished write when the program is killed", async () => {
  const dir = tempDir();
  const child = spawn(process.execPath, [fileURLToPath(new URL("./writer.ts", import.meta.url)), join(dir, "data.db")], { stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  await new Promise<void>((resolve, reject) => {
    child.on("exit", () => reject(new Error("writer stopped by itself")));
    child.stdout.on("data", (d) => {
      out += d;
      if (out.split("\n").length > 40) {
        child.removeAllListeners("exit");
        child.on("exit", () => resolve());
        child.kill("SIGKILL");
      }
    });
  });
  const last = Number(out.split("\n").slice(0, -1).at(-1));
  const { db } = tempStore(dir);
  expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  const { n } = db.prepare("SELECT count(*) n FROM settings").get() as { n: number };
  expect(last).toBeGreaterThanOrEqual(40);
  expect(n).toBeGreaterThanOrEqual(last);
}, 20_000);

test("a copy has everything, replaces an older copy and never the data itself", async () => {
  const dir = tempDir(), store = tempStore(dir), to = join(tempDir(), "copy.db");
  store.db.exec("UPDATE workspaces SET name = 'Mine'");
  writeFileSync(to, "an older copy");
  copyStore(store, to);
  expect(existsSync(`${to}.part`)).toBe(false);
  const copy = openStore(to);
  expect(copy.db.prepare("SELECT name FROM workspaces").all()).toEqual([{ name: "Mine" }]);
  copy.close();
  expect(codeOf(() => copyStore(store, store.path.toUpperCase()))).toBe("data-here");
  expect(codeOf(() => copyStore(store, join(dir, "passwords.key")))).toBe("data-here"); // nothing that lies next to the data may be replaced
  expect(store.db.prepare("SELECT name FROM workspaces").all()).toEqual([{ name: "Mine" }]);
});

test("a failed copy leaves the older one", () => {
  const dir = tempDir(), store = tempStore(dir), to = join(dir, "no such folder", "copy.db");
  expect(() => copyStore(store, to)).toThrow();
  expect(existsSync(to)).toBe(false);
});

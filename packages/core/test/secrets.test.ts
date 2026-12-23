import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, expect, test } from "vitest";
import { Library } from "../src/library.ts";
import { Secrets } from "../src/secrets.ts";
import type { Store } from "../src/store.ts";
import { codeOf, tempStore } from "./helpers.ts";

const key = randomBytes(32);
let store: Store, secrets: Secrets, a: number, b: number, mail: string;
const fields = [{ name: "Login", value: "anna", secret: false }, { name: "Password", value: "demo-secret", secret: true }];
beforeEach(() => {
  store = tempStore();
  const lib = new Library(store);
  secrets = new Secrets(store, key);
  mail = lib.createCategory({ name: "Mail" }).id;
  a = lib.createProfile({ workspaceId: 1, email: "a@example.com" }).id;
  b = lib.createProfile({ workspaceId: 1, email: "b@example.com" }).id;
});

test("reads back what was saved", () => {
  const id = secrets.save({ profileId: a, categoryId: mail, label: "Main", fields });
  expect(secrets.list(a)).toEqual([{ id, profileId: a, categoryId: mail, label: "Main", fields }]);
  secrets.save({ id, profileId: a, categoryId: null, label: "Spare", fields: [] });
  expect(secrets.list(a)).toEqual([{ id, profileId: a, categoryId: null, label: "Spare", fields: [] }]);
  expect(secrets.list(b)).toEqual([]);
});

test("the password text is not in the files on disk", () => {
  secrets.save({ profileId: a, categoryId: null, label: "Main", fields });
  for (const f of [store.path, `${store.path}-wal`]) if (existsSync(f)) expect(readFileSync(f).includes("demo-secret")).toBe(false);
});

test("a wrong key locks passwords and never overwrites them", () => {
  const id = secrets.save({ profileId: a, categoryId: null, label: "Main", fields });
  const other = new Secrets(store, randomBytes(32));
  expect(codeOf(() => other.list(a))).toBe("secrets-locked");
  expect(codeOf(() => other.save({ id, profileId: a, categoryId: null, label: "Main", fields: [] }))).toBe("secrets-locked");
  expect(codeOf(() => other.save({ profileId: b, categoryId: null, label: "New", fields: [] }))).toBe("secrets-locked");
  expect(new Secrets(store, key).list(a)[0]?.fields).toEqual(fields);
});

test("a record moved to another profile cannot be read", () => {
  secrets.save({ profileId: a, categoryId: null, label: "Main", fields });
  store.db.prepare("UPDATE creds SET profile_id = ?").run(b);
  expect(codeOf(() => secrets.list(b))).toBe("secrets-locked");
});

test("the summary works without the key", () => {
  secrets.save({ profileId: a, categoryId: mail, label: "Main", fields });
  secrets.save({ profileId: a, categoryId: mail, label: "Second", fields });
  expect(new Secrets(store, randomBytes(32)).summary()).toEqual([{ profileId: a, categoryId: mail }]);
});

test("checks input", () => {
  expect(codeOf(() => new Secrets(store, randomBytes(16)))).toBe("invalid");
  expect(codeOf(() => secrets.save({ profileId: 99, categoryId: null, label: "x", fields: [] }))).toBe("not-found");
  expect(codeOf(() => secrets.save({ profileId: a, categoryId: "nope", label: "x", fields: [] }))).toBe("not-found");
  expect(codeOf(() => secrets.save({ profileId: a, categoryId: null, label: "", fields: [] }))).toBe("invalid");
  const id = secrets.save({ profileId: a, categoryId: null, label: "x", fields: [] });
  expect(codeOf(() => secrets.save({ id, profileId: b, categoryId: null, label: "x", fields: [] }))).toBe("invalid");
  expect(codeOf(() => secrets.save({ id: 999, profileId: a, categoryId: null, label: "x", fields: [] }))).toBe("not-found");
});

test("without a key passwords are locked, the rest works", () => {
  secrets.save({ profileId: a, categoryId: null, label: "Main", fields });
  const locked = new Secrets(store, null);
  expect(codeOf(() => locked.list(a))).toBe("secrets-locked");
  expect(codeOf(() => locked.list(b))).toBe("secrets-locked");
  expect(codeOf(() => locked.save({ profileId: b, categoryId: null, label: "x", fields: [] }))).toBe("secrets-locked");
  expect(locked.summary()).toHaveLength(1);
});

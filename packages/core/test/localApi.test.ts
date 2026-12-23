import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { createLocalApi } from "../src/localApi.ts";
import { runApiContract } from "./api.contract.ts";
import { tempStore } from "./helpers.ts";

runApiContract("this PC", async () => createLocalApi(tempStore(), randomBytes(32)));

test("a failing listener does not break the change or other listeners", async () => {
  const api = createLocalApi(tempStore(), randomBytes(32));
  let heard = 0;
  api.onChange(() => { throw new Error("broken listener"); });
  api.onChange(() => heard++);
  await api.createFolder({ name: "Work" });
  expect(heard).toBe(1);
  expect(await api.folders()).toHaveLength(1);
});

test("settings do not show the password key check", async () => {
  const api = createLocalApi(tempStore(), randomBytes(32));
  const p = await api.createProfile({ workspaceId: 1, email: "a@example.com" });
  await api.saveCred({ profileId: p.id, categoryId: null, label: "x", fields: [] });
  expect(await api.settings()).toEqual({});
});

test("is quick with 70 profiles, 130 categories and 300 passwords", async () => {
  const store = tempStore();
  const api = createLocalApi(store, randomBytes(32));
  store.db.exec("BEGIN");
  const cats: string[] = [], ids: number[] = [];
  for (let i = 0; i < 130; i++) cats.push((await api.createCategory({ name: `Category ${i}` })).id);
  for (let i = 0; i < 70; i++) {
    ids.push((await api.createProfile({ workspaceId: 1, email: `p${i}@example.com`, note: "note ".repeat(40), categoryIds: cats.filter((_, c) => (c + i) % 9 === 0) })).id);
  }
  for (let i = 0; i < 300; i++) await api.saveCred({ profileId: ids[i % 70]!, categoryId: cats[i % 130]!, label: "Main", fields: [{ name: "Password", value: "demo", secret: true }] });
  store.db.exec("COMMIT");
  const start = performance.now();
  const [profiles, summary] = await Promise.all([api.profiles(1), api.credSummary()]);
  const spent = performance.now() - start;
  expect([profiles.length, summary.length > 0]).toEqual([70, true]);
  expect(spent).toBeLessThan(100);
});

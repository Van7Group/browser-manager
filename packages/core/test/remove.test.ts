import { beforeEach, expect, test } from "vitest";
import { randomBytes } from "node:crypto";
import { createLocalApi } from "../src/index.ts";
import { tempStore } from "./helpers.ts";

let store: ReturnType<typeof tempStore>, api: ReturnType<typeof createLocalApi>;
beforeEach(() => { store = tempStore(); api = createLocalApi(store, randomBytes(32)); });

test("a folder goes, its categories stay", async () => {
  const f = await api.createFolder({ name: "Work" }), c = await api.createCategory({ name: "Mail", folderId: f.id });
  await api.remove("folder", f.id);
  expect(await api.categories()).toMatchObject([{ id: c.id, folderId: null }]);
});

test("a category takes its notes and passwords along, profiles stay", async () => {
  const c = await api.createCategory({ name: "Mail" }), p = await api.createProfile({ workspaceId: 1, email: "a@example.com", categoryIds: [c.id] });
  await api.saveCred({ profileId: p.id, categoryId: c.id, label: "Main", fields: [] });
  await api.remove("category", c.id);
  expect([await api.creds(p.id), (await api.profiles(1))[0]!.categoryIds]).toEqual([[], []]);
});

test("the last workspace stays, a deleted one is remembered for linked computers", async () => {
  await expect(api.remove("workspace", 1)).rejects.toMatchObject({ code: "invalid" });
  const w = await api.createWorkspace("Second"), p = await api.createProfile({ workspaceId: w.id, email: "a@example.com" });
  await api.remove("workspace", w.id);
  await expect(api.profile(p.id)).rejects.toMatchObject({ code: "not-found" });
  expect(store.db.prepare("SELECT count(*) n FROM removed").get()!.n).toBe(1);
  await expect(api.remove("note", 5)).rejects.toMatchObject({ code: "not-found" });
});

test("icons may be PNG, JPEG, WebP, GIF or ICO, and what they say must be true", async () => {
  const c = await api.createCategory({ name: "Mail" });
  const heads = { png: "89504e470d0a1a0a", jpeg: "ffd8ffe0", webp: "524946460000000057454250", gif: "474946383961", "x-icon": "00000100" };
  for (const [type, hex] of Object.entries(heads)) {
    const icon = `data:image/${type};base64,${Buffer.from(`${hex}00112233`, "hex").toString("base64")}`;
    expect((await api.updateCategory(c.id, { icon })).icon).toBe(icon);
  }
  for (const icon of ["data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,/9j/4AAR", "https://example.com/a.png"]) await expect(api.updateCategory(c.id, { icon })).rejects.toMatchObject({ code: "invalid" });
});

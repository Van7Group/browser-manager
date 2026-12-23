import { beforeEach, expect, test } from "vitest";
import { Library } from "../src/library.ts";
import { PerCategory } from "../src/perCategory.ts";
import type { Store } from "../src/store.ts";
import { codeOf, tempStore } from "./helpers.ts";

let store: Store, lib: Library, per: PerCategory;
beforeEach(() => {
  store = tempStore();
  lib = new Library(store);
  per = new PerCategory(store);
});
const add = (name: string, categoryIds: string[] = [], workspaceId = 1) =>
  lib.createProfile({ workspaceId, email: `${name}@example.com`, categoryIds });
const ids = (ws = 1) => lib.profiles(ws).map((p) => p.id);
const png = (bytes: number) => {
  const b = Buffer.alloc(bytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  return `data:image/png;base64,${b.toString("base64")}`;
};

test("puts a new profile first", () => {
  const a = add("a"), b = add("b");
  expect(ids()).toEqual([b.id, a.id]);
});

test("changing only the note keeps the order and categories", () => {
  const c = lib.createCategory({ name: "Mail" });
  const a = add("a", [c.id]);
  add("b");
  const before = ids();
  expect(lib.updateProfile(a.id, { note: "hello" })).toMatchObject({ note: "hello", categoryIds: [c.id], email: "a@example.com" });
  expect(ids()).toEqual(before);
});

test("does not erase a note without a clear request", () => {
  const a = add("a");
  lib.updateProfile(a.id, { note: "keep me" });
  expect(codeOf(() => lib.updateProfile(a.id, { note: "", email: "new@example.com" }))).toBe("note-clear-confirm");
  expect(lib.profile(a.id)).toMatchObject({ note: "keep me", email: "a@example.com" });
  expect(lib.updateProfile(a.id, { note: "" }, { clearNote: true }).note).toBe("");
});

test("reordering with an unknown profile changes nothing", () => {
  const a = add("a"), b = add("b");
  expect(codeOf(() => lib.reorderProfiles([a.id, 999, b.id]))).toBe("not-found");
  expect(ids()).toEqual([b.id, a.id]);
});

test("reordering part of the list leaves the others where they were", () => {
  const [a, b, c, d] = [add("a"), add("b"), add("c"), add("d")].map((p) => p.id) as [number, number, number, number];
  expect(ids()).toEqual([d, c, b, a]);
  lib.reorderProfiles([a, d]);
  expect(ids()).toEqual([a, c, b, d]);
  expect(codeOf(() => lib.reorderProfiles([a, a]))).toBe("invalid");
});

test("assigning keeps the note and color of profiles already there", () => {
  const cat = lib.createCategory({ name: "Mail" });
  const a = add("a", [cat.id]), b = add("b");
  per.setNote(a.id, cat.id, "inside");
  per.setColor(a.id, cat.id, "#4f83cc");
  lib.assign(1, cat.id, [a.id, b.id]);
  expect(per.view(cat.id).find((v) => v.profileId === a.id)).toMatchObject({ note: "inside", color: "#4f83cc" });
  lib.assign(1, cat.id, [b.id]);
  expect(per.view(cat.id).map((v) => v.profileId)).toEqual([b.id]);
  lib.assign(1, cat.id, [a.id, b.id]);
  expect(per.view(cat.id).find((v) => v.profileId === a.id)?.note).toBe("inside");
});

test("assigning in one workspace does not touch another", () => {
  const cat = lib.createCategory({ name: "Mail" });
  const ws = lib.createWorkspace("Laptop");
  const far = add("far", [cat.id], ws.id), near = add("near");
  lib.assign(1, cat.id, [near.id]);
  expect(lib.profile(far.id).categoryIds).toEqual([cat.id]);
  expect(codeOf(() => lib.assign(1, cat.id, [far.id]))).toBe("invalid");
});

test("accepts only a picture up to 1 MB as a category icon", () => {
  const cat = lib.createCategory({ name: "Mail" });
  expect(lib.updateCategory(cat.id, { icon: png(1000) }).icon).toBe(png(1000));
  expect(codeOf(() => lib.updateCategory(cat.id, { icon: png(1024 * 1024 + 1) }))).toBe("invalid");
  expect(codeOf(() => lib.updateCategory(cat.id, { icon: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` }))).toBe("invalid");
  expect(codeOf(() => lib.updateCategory(cat.id, { icon: "https://example.com/a.png" }))).toBe("invalid");
});

test("checks lengths and values", () => {
  const a = add("a");
  expect(codeOf(() => lib.createProfile({ workspaceId: 1, email: "x".repeat(321) }))).toBe("invalid");
  expect(codeOf(() => lib.createProfile({ workspaceId: 1, email: "  " }))).toBe("invalid");
  expect(codeOf(() => lib.createProfile({ workspaceId: 77, email: "a@example.com" }))).toBe("not-found");
  expect(lib.updateProfile(a.id, { note: "n".repeat(20_000) }).note).toHaveLength(20_000);
  expect(codeOf(() => lib.updateProfile(a.id, { note: "n".repeat(20_001) }))).toBe("invalid");
  expect(codeOf(() => lib.updateProfile(a.id, { color: "red;background:url(x)" }))).toBe("invalid");
  expect(codeOf(() => lib.updateProfile(a.id, { categoryIds: ["nope"] }))).toBe("not-found");
  expect(codeOf(() => lib.updateProfile(a.id, { kind: "other" as "data" }))).toBe("invalid");
});

test("folders and categories can be renamed, moved, folded and reordered", () => {
  const work = lib.createFolder({ name: "Work" }), home = lib.createFolder({ name: "Home" });
  const mail = lib.createCategory({ name: "Mail", folderId: work.id }), docs = lib.createCategory({ name: "Docs", folderId: work.id });
  lib.reorderFolders([home.id, work.id]);
  lib.reorderCategories([docs.id, mail.id]);
  expect(lib.updateFolder(work.id, { name: " Job ", collapsed: true })).toMatchObject({ name: "Job", collapsed: true });
  lib.updateCategory(mail.id, { folderId: home.id });
  expect(lib.folders().map((f) => f.name)).toEqual(["Home", "Job"]);
  expect(lib.categories().map((c) => [c.name, c.folderId])).toEqual([["Docs", work.id], ["Mail", home.id]]);
  expect(codeOf(() => lib.updateCategory(mail.id, { folderId: "nope" }))).toBe("not-found");
  expect(codeOf(() => lib.updateFolder(work.id, { name: "" }))).toBe("invalid");
});

test("workspaces can be created, renamed and reordered", () => {
  const two = lib.createWorkspace("Two");
  lib.renameWorkspace(two.id, "Laptop");
  lib.reorderWorkspaces([two.id, 1]);
  expect(lib.workspaces()).toEqual([{ id: two.id, name: "Laptop", home: null }, { id: 1, name: "My PC", home: null }]);
});

test("puts one profile into a category and out, without touching its other categories", () => {
  const own = new Library(tempStore());
  const [a, b] = ["A", "B"].map((name) => own.createCategory({ name }).id) as [string, string];
  const p = own.createProfile({ workspaceId: own.workspaces()[0]!.id, email: "one@example.com" });
  own.setInCategory(p.id, a, true);
  own.setInCategory(p.id, b, true);
  own.setInCategory(p.id, a, true);
  expect(own.profile(p.id).categoryIds).toEqual([a, b]);
  own.setInCategory(p.id, a, false);
  expect(own.profile(p.id).categoryIds).toEqual([b]);
  expect(codeOf(() => own.setInCategory(999, a, true))).toBe("not-found");
  expect(codeOf(() => own.setInCategory(p.id, "none", true))).toBe("not-found");
});

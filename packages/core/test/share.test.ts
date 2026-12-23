import { randomBytes } from "node:crypto";
import { beforeEach, expect, test } from "vitest";
import { createLocalApi } from "../src/localApi.ts";
import { createShare, type SharedWorkspace } from "../src/link/share.ts";
import type { Api } from "../src/types.ts";
import { tempStore } from "./helpers.ts";

function computer(me: string) {
  const store = tempStore(), key = randomBytes(32);
  return { me, store, key, api: createLocalApi(store, key), share: createShare(store, () => key, () => me) };
}
type Pc = ReturnType<typeof computer>;
const no = (code: string) => expect.objectContaining({ code });
const wire = (s: SharedWorkspace) => JSON.parse(JSON.stringify(s)) as SharedWorkspace;
/** Everything that `from` is the home of goes to `to`. */
function send(from: Pc, to: Pc) {
  return from.share.list().filter((w) => w.home === from.me).map((w) => to.share.apply(wire(from.share.read(w.uid))));
}
async function foreign(pc: Pc) {
  const w = (await pc.api.workspaces()).find((x) => x.home !== null)!;
  return { w, list: w ? await pc.api.profiles(w.id) : [] };
}

let a: Pc, b: Pc, anna: number, mail: string;
beforeEach(async () => {
  a = computer("pc-a"); b = computer("pc-b");
  const folder = await a.api.createFolder({ name: "Work" });
  mail = (await a.api.createCategory({ name: "Mail", folderId: folder.id, color: "#4c9a6a" })).id;
  await b.api.createProfile({ workspaceId: 1, email: "own@example.com" }); // so that the numbers are different
  anna = (await a.api.createProfile({ workspaceId: 1, email: "anna@example.com", note: "general", categoryIds: [mail] })).id;
  await a.api.setCategoryNote(anna, mail, "inside");
  await a.api.saveCred({ profileId: anna, categoryId: mail, label: "Main", fields: [{ name: "Password", value: "demo-secret", secret: true }] });
  await a.api.createNote({ workspaceId: 1, title: "List", body: "text" });
});

test("the other computer sees everything, with passwords under its own key", async () => {
  expect(send(a, b)).toEqual([true]);
  const { w, list } = await foreign(b), copy = list[0]!;
  expect(w).toMatchObject({ name: "My PC", home: "pc-a" });
  expect(copy).toMatchObject({ email: "anna@example.com", note: "general" });
  expect(copy.id).not.toBe(anna);
  const [category] = await b.api.categories();
  expect(category).toMatchObject({ name: "Mail", color: "#4c9a6a" });
  expect((await b.api.folders()).map((f) => f.name)).toEqual(["Work"]);
  expect((await b.api.categoryView(category!.id))[0]).toMatchObject({ profileId: copy.id, note: "inside" });
  expect((await b.api.creds(copy.id))[0]).toMatchObject({ label: "Main", categoryId: category!.id, fields: [{ value: "demo-secret" }] });
  expect((await b.api.notes(w.id))[0]).toMatchObject({ title: "List", body: "text" });
  expect((await b.api.workspaces()).filter((x) => x.home === null)).toHaveLength(1);
  expect((await b.api.profiles(1)).map((p) => p.email)).toEqual(["own@example.com"]);
});

test("nothing can be changed where the home is another computer", async () => {
  send(a, b);
  const { w, list } = await foreign(b), id = list[0]!.id, [category] = await b.api.categories(), [cred] = await b.api.creds(id), [note] = await b.api.notes(w.id);
  const before = JSON.stringify([await b.api.profiles(w.id), await b.api.creds(id), await b.api.notes(w.id), await b.api.categoryView(category!.id)]);
  const tries: ((api: Api) => Promise<unknown>)[] = [
    (x) => x.renameWorkspace(w.id, "Mine"), (x) => x.createProfile({ workspaceId: w.id, email: "new@example.com" }),
    (x) => x.updateProfile(id, { email: "z@example.com" }), (x) => x.updateProfile(id, { note: "z" }), (x) => x.updateProfile(id, { categoryIds: [] }),
    (x) => x.assign(w.id, category!.id, []), (x) => x.setInCategory(id, category!.id, false), (x) => x.setCategoryNote(id, category!.id, "z"), (x) => x.setCategoryColor(id, category!.id, "#4c9a6a"),
    (x) => x.saveCred({ profileId: id, categoryId: null, label: "z", fields: [] }), (x) => x.saveCred({ ...cred!, label: "z" }),
    (x) => x.createNote({ workspaceId: w.id, title: "z" }), (x) => x.updateNote(note!.id, { body: "z" }),
    (x) => x.remove("profile", id), (x) => x.remove("workspace", w.id), (x) => x.remove("cred", cred!.id), (x) => x.remove("note", note!.id), (x) => x.remove("category", category!.id),
  ];
  for (const [i, run] of tries.entries()) await expect(run(b.api), `try ${i}`).rejects.toThrow(no("other-home"));
  expect(JSON.stringify([await b.api.profiles(w.id), await b.api.creds(id), await b.api.notes(w.id), await b.api.categoryView(category!.id)])).toBe(before);
  await b.api.reorderWorkspaces([w.id, 1]); // only how it looks here
});

test("changes and deletions follow, numbers of profiles stay, repeats do nothing", async () => {
  send(a, b);
  const id = (await foreign(b)).list[0]!.id;
  expect(send(a, b)).toEqual([false]);
  await a.api.updateProfile(anna, { email: "anna2@example.com" });
  const bob = await a.api.createProfile({ workspaceId: 1, email: "bob@example.com" });
  expect(send(a, b)).toEqual([true]);
  expect((await foreign(b)).list.map((p) => p.email).sort()).toEqual(["anna2@example.com", "bob@example.com"]);
  expect((await foreign(b)).list.find((p) => p.email.startsWith("anna"))!.id).toBe(id);
  await a.api.remove("profile", bob.id);
  await a.api.renameWorkspace(1, "Desk");
  const gone: unknown[] = [];
  b.share.apply(wire(a.share.read(a.share.list()[0]!.uid)), (ids) => gone.push(...ids));
  expect(gone).toHaveLength(1);
  expect((await foreign(b)).w.name).toBe("Desk");
  expect((await foreign(b)).list).toHaveLength(1);
  expect((await b.api.profiles(1)).map((p) => p.email)).toEqual(["own@example.com"]);
});

test("an older state never replaces a newer one", async () => {
  const uid = a.share.list()[0]!.uid, old = wire(a.share.read(uid));
  await a.api.updateProfile(anna, { note: "newer" });
  a.share.list();
  b.share.apply(wire(a.share.read(uid)));
  expect(b.share.apply(old)).toBe(false);
  expect((await foreign(b)).list[0]!.note).toBe("newer");
});

test("the home moves, and the former one cannot write over it any more", async () => {
  send(a, b);
  const uid = a.share.list()[0]!.uid, late = wire(a.share.read(uid));
  const taken = b.share.take(uid);
  expect(taken).toBe(late.epoch + 1);
  expect((await b.api.workspaces()).every((w) => w.home === null)).toBe(true);
  const copy = (await b.api.profiles((await b.api.workspaces())[1]!.id))[0]!;
  await b.api.updateProfile(copy.id, { note: "changed on b" });
  await a.api.updateProfile(anna, { note: "late change on a" });
  a.share.list();
  expect(b.share.apply(wire(a.share.read(uid)))).toBe(false);
  expect(b.share.apply(late)).toBe(false);
  b.share.list();
  expect(a.share.apply(wire(b.share.read(uid)))).toBe(true);
  expect(await a.api.profile(anna)).toMatchObject({ note: "changed on b" });
  expect((await a.api.workspaces())[0]!.home).toBe("pc-b");
  await expect(a.api.updateProfile(anna, { note: "again" })).rejects.toThrow(no("other-home"));
});

test("a category with the same name is one category, and own ones are never renamed or removed from outside", async () => {
  const own = await b.api.createCategory({ name: "mail" });
  send(a, b);
  expect((await b.api.categories()).map((c) => c.name)).toEqual(["mail"]);
  await a.api.updateCategory(mail, { name: "Letters" });
  send(a, b);
  expect((await b.api.categories()).map((c) => [c.id, c.name])).toEqual([[own.id, "mail"]]);
});

test("a category that came from outside follows its home and leaves when nobody uses it", async () => {
  send(a, b);
  await a.api.updateCategory(mail, { name: "Letters" });
  send(a, b);
  expect((await b.api.categories()).map((c) => c.name)).toEqual(["Letters"]);
  await a.api.remove("category", mail);
  send(a, b);
  expect(await b.api.categories()).toEqual([]);
});

test("a restored twin gets its own identity, so linking joins nothing by mistake", () => {
  const before = a.share.list()[0]!.uid;
  a.share.renew([before]);
  expect(a.share.list()[0]!.uid).not.toBe(before);
  send(a, b);
  expect(b.share.list()).toHaveLength(2);
});

test("rubbish from the other side changes nothing", async () => {
  const good = wire(a.share.read(a.share.list()[0]!.uid));
  for (const change of [{ uid: "x" }, { name: "" }, { epoch: -1 }, { version: 1.5 }, { profiles: [{}] }, { profiles: null }, { home: "" }, { profiles: [good.profiles[0], good.profiles[0]] }] as object[]) {
    expect(() => b.share.apply({ ...good, ...change } as SharedWorkspace), JSON.stringify(change).slice(0, 40)).toThrow();
    expect((await b.api.workspaces())).toHaveLength(1);
    expect(await b.api.categories()).toEqual([]);
  }
  await b.api.createProfile({ workspaceId: 1, email: "still@example.com" });
});

test("two categories with one name in different folders stay two", async () => {
  const home = await a.api.createFolder({ name: "Personal" });
  const second = await a.api.createCategory({ name: "Mail", folderId: home.id });
  await a.api.setInCategory(anna, second.id, true);
  await a.api.setCategoryNote(anna, second.id, "personal");
  await b.api.createCategory({ name: "Mail" });
  expect(send(a, b)).toEqual([true]);
  const { list } = await foreign(b), notes = [];
  for (const id of list[0]!.categoryIds) notes.push((await b.api.categoryView(id)).find((v) => v.profileId === list[0]!.id)!.note);
  expect(notes.sort()).toEqual(["inside", "personal"]);
  await a.api.updateProfile(anna, { note: "again" });
  expect(send(a, b)).toEqual([true]);
  expect((await foreign(b)).list[0]!.categoryIds).toHaveLength(2);
});


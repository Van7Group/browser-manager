import { beforeEach, expect, test } from "vitest";
import { Library } from "../src/library.ts";
import { PerCategory } from "../src/perCategory.ts";
import { codeOf, tempStore } from "./helpers.ts";

let lib: Library, per: PerCategory, mail: string, video: string, a: number, b: number;
beforeEach(() => {
  const store = tempStore();
  lib = new Library(store);
  per = new PerCategory(store);
  mail = lib.createCategory({ name: "Mail" }).id;
  video = lib.createCategory({ name: "Video" }).id;
  a = lib.createProfile({ workspaceId: 1, email: "a@example.com", note: "general", categoryIds: [mail, video] }).id;
  b = lib.createProfile({ workspaceId: 1, email: "b@example.com", categoryIds: [mail, video] }).id;
});
const order = (c: string) => per.view(c).map((v) => v.profileId);

test("order in one category does not change another or the main list", () => {
  const main = lib.profiles(1).map((p) => p.id), other = order(video);
  per.reorder(mail, [b, a]);
  expect(order(mail)).toEqual([b, a]);
  per.reorder(mail, [a, b]);
  expect(order(mail)).toEqual([a, b]);
  expect(order(video)).toEqual(other);
  expect(lib.profiles(1).map((p) => p.id)).toEqual(main);
});

test("a category note does not change the general note", () => {
  per.setNote(a, mail, "mail only");
  expect(lib.profile(a).note).toBe("general");
  expect(per.view(video).find((v) => v.profileId === a)?.note).toBe("");
});

test("an empty note over text needs a clear request", () => {
  per.setNote(a, mail, "text");
  expect(codeOf(() => per.setNote(a, mail, ""))).toBe("note-clear-confirm");
  expect(per.view(mail).find((v) => v.profileId === a)?.note).toBe("text");
  per.setNote(a, mail, "", { clear: true });
  expect(per.view(mail).find((v) => v.profileId === a)?.note).toBe("");
});

test("two quick edits keep the last one", () => {
  per.setNote(a, mail, "а");
  per.setNote(a, mail, "б");
  per.setNote(a, mail, "б");
  expect(per.view(mail).find((v) => v.profileId === a)?.note).toBe("б");
});

test("rejects a profile outside the category", () => {
  const c = lib.createProfile({ workspaceId: 1, email: "c@example.com" }).id;
  expect(codeOf(() => per.setNote(c, mail, "x"))).toBe("not-found");
  expect(codeOf(() => per.setColor(c, mail, "#ffffff"))).toBe("not-found");
  expect(codeOf(() => per.reorder(mail, [a, c]))).toBe("not-found");
  expect(codeOf(() => per.view("nope"))).toBe("not-found");
});

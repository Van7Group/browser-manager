import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Library } from "../src/library.ts";
import { Notes } from "../src/notes.ts";
import { codeOf, tempStore } from "./helpers.ts";

let notes: Notes, second: number;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T10:00:00Z") });
  const store = tempStore();
  notes = new Notes(store);
  second = new Library(store).createWorkspace("Laptop").id;
});
afterEach(() => void vi.useRealTimers());
const later = () => vi.setSystemTime(Date.now() + 1000);

test("shows pinned notes first, then the most recently changed", () => {
  const one = notes.create({ workspaceId: 1, title: "one" });
  later();
  const two = notes.create({ workspaceId: 1, title: "two" });
  later();
  const pinned = notes.create({ workspaceId: 1, title: "pinned", pinned: true });
  later();
  notes.update(one.id, { body: "text" });
  expect(notes.list(1).map((n) => n.id)).toEqual([pinned.id, one.id, two.id]);
});

test("pinning or recolouring does not count as an edit", () => {
  const one = notes.create({ workspaceId: 1, title: "one" });
  later();
  expect(notes.update(one.id, { pinned: true, color: "#4f83cc" })).toMatchObject({ updatedAt: one.updatedAt, pinned: true });
});

test("keeps notes of workspaces apart", () => {
  notes.create({ workspaceId: second, title: "far" });
  expect(notes.list(1)).toEqual([]);
});

test("checks input", () => {
  expect(codeOf(() => notes.create({ workspaceId: 99, title: "x" }))).toBe("not-found");
  expect(codeOf(() => notes.create({ workspaceId: 1, body: "x".repeat(100_001) }))).toBe("invalid");
  expect(codeOf(() => notes.update(99, { title: "x" }))).toBe("not-found");
});

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { MARK, openPlace } from "../src/place.ts";

let top: string, data: string;
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "bm-place-"));
  mkdirSync((data = join(top, "data")));
});
afterEach(() => rmSync(top, { recursive: true, force: true }));
const fill = (dir: string) => {
  mkdirSync(join(dir, "1", "Default"), { recursive: true });
  writeFileSync(join(dir, "1", "Default", "Cookies"), "demo");
};
const code = (c: string) => expect.objectContaining({ code: c });

test("keeps profiles next to the data until another folder is chosen", () => {
  const place = openPlace(data);
  expect(place.dir()).toBe(join(data, "profiles"));
  expect(openPlace(data).dir()).toBe(join(data, "profiles"));
});

test("never makes an empty folder in place of a missing one", () => {
  const place = openPlace(data), dir = place.dir();
  fill(dir);
  renameSync(dir, `${dir}-away`);
  expect(() => place.dir()).toThrow(code("folder-missing"));
  expect(() => openPlace(data).dir()).toThrow(code("folder-missing"));
  expect(existsSync(dir)).toBe(false);
  mkdirSync(dir); // another disk under the same letter
  expect(() => place.dir()).toThrow(code("folder-missing"));
  expect(readdirSync(dir)).toEqual([]);
  rmSync(dir, { recursive: true });
  renameSync(`${dir}-away`, dir);
  expect(place.dir()).toBe(dir);
});

test("moves everything and removes the old folder", async () => {
  const place = openPlace(data), from = place.dir(), to = join(top, "big disk");
  fill(from);
  mkdirSync(to);
  await place.move(to);
  expect(place.dir()).toBe(to);
  expect(openPlace(data).dir()).toBe(to);
  expect(readFileSync(join(to, "1", "Default", "Cookies"), "utf8")).toBe("demo");
  expect(existsSync(from)).toBe(false);
});

test("a folder with other files gets a folder of ours inside", async () => {
  const place = openPlace(data), to = join(top, "docs");
  fill(place.dir());
  mkdirSync(to);
  writeFileSync(join(to, "letter.txt"), "mine");
  await place.move(to);
  expect(place.dir()).toBe(join(to, "Browser Manager profiles"));
  expect(readFileSync(join(to, "letter.txt"), "utf8")).toBe("mine");
});

test("refuses its own folder, a folder inside it and an occupied one", async () => {
  const place = openPlace(data), from = place.dir();
  fill(from);
  mkdirSync(join(from, "inner"));
  const busy = join(top, "busy");
  mkdirSync(join(busy, "Browser Manager profiles", "1"), { recursive: true });
  for (const to of [from, from.toUpperCase(), join(from, "inner"), busy, "relative"]) await expect(place.move(to)).rejects.toThrow(code("folder-bad"));
  expect(place.dir()).toBe(from);
  expect(existsSync(join(from, "1", "Default", "Cookies"))).toBe(true);
});

test("a copy that differs is not trusted, the old folder keeps working and a second try succeeds", async () => {
  const place = openPlace(data, { copied: (dir) => writeFileSync(join(dir, "1", "Default", "Cookies"), "de") });
  const from = place.dir(), to = join(top, "new");
  fill(from);
  mkdirSync(to);
  await expect(place.move(to)).rejects.toThrow(code("move-failed"));
  expect(place.dir()).toBe(from);
  expect(readFileSync(join(from, "1", "Default", "Cookies"), "utf8")).toBe("demo");
  const again = openPlace(data);
  await again.move(to);
  expect(again.dir()).toBe(to);
});

test("folders of profiles deleted for good go away, later if the disk is absent now", () => {
  const place = openPlace(data), dir = place.dir();
  fill(dir);
  mkdirSync(join(dir, "2"));
  renameSync(dir, `${dir}-away`);
  place.forget([1]);
  renameSync(`${dir}-away`, dir);
  openPlace(data).forget([]);
  expect(readdirSync(dir).sort()).toEqual(["2", MARK]);
});

test("a disk that came back under another letter is recognised, nothing is copied", async () => {
  const place = openPlace(data), from = place.dir(), to = join(top, "E");
  fill(from);
  renameSync(from, to);
  await place.move(to);
  expect(place.dir()).toBe(to);
  expect(readdirSync(to).sort()).toEqual(["1", MARK]);
});

test("when the old disk is lost, a fresh folder is made only on request", async () => {
  const place = openPlace(data), from = place.dir(), to = join(top, "fresh");
  renameSync(from, `${from}-away`);
  mkdirSync(to);
  await expect(place.move(to)).rejects.toThrow(code("folder-missing"));
  place.fresh(to);
  expect(place.dir()).toBe(to);
  renameSync(`${from}-away`, from);
  expect(place.dir()).toBe(to);
  expect(() => place.fresh(join(top, "again"))).toThrow(code("invalid")); // the folder works, there is nothing to replace
});

test("folders with similar names that are not ours survive a move, even when the profiles lie in one", async () => {
  const place = openPlace(data), first = join(top, "X.part");
  fill(place.dir());
  mkdirSync(first);
  await place.move(first);
  await place.move(join(top, "X"));
  expect(readFileSync(join(top, "X", "1", "Default", "Cookies"), "utf8")).toBe("demo");
  mkdirSync(join(top, "Y.part"));
  writeFileSync(join(top, "Y.part", "photo.jpg"), "mine");
  await place.move(join(top, "Y"));
  expect(readFileSync(join(top, "Y.part", "photo.jpg"), "utf8")).toBe("mine");
});

test("a half-finished copy does not carry the mark of the real folder", async () => {
  let seen: string[] = [];
  const place = openPlace(data, { copied: (dir) => void (seen = readdirSync(dir)) }), to = join(top, "new");
  fill(place.dir());
  await place.move(to);
  expect(seen).toEqual(["1"]);
  expect(readdirSync(to).sort()).toEqual(["1", MARK]);
});

test("a copy left by a power cut is removed at the next start, and only that", async () => {
  const saved = join(data, "place.json");
  openPlace(data);
  const waste = join(top, ".browser-manager-abc");
  mkdirSync(waste);
  writeFileSync(join(waste, "a"), "x");
  writeFileSync(saved, JSON.stringify({ ...JSON.parse(readFileSync(saved, "utf8")), waste: [waste, join(top, "data")] }));
  await openPlace(data).tidy();
  expect(existsSync(waste)).toBe(false);
  expect(existsSync(data)).toBe(true); // not a name that we give
  expect(JSON.parse(readFileSync(saved, "utf8")).waste).toEqual([]);
});

test("the former folder stays while the new one is out of reach", async () => {
  const place = openPlace(data), from = place.dir(), usb = join(top, "usb"), mark = readFileSync(join(from, MARK), "utf8"), saved = join(data, "place.json");
  fill(from);
  mkdirSync(usb);
  await place.move(join(usb, "new"));
  fill(from); // something kept it from going away
  writeFileSync(join(from, MARK), mark);
  writeFileSync(saved, JSON.stringify({ ...JSON.parse(readFileSync(saved, "utf8")), left: from }));
  renameSync(usb, join(top, "unplugged"));
  await openPlace(data).tidy();
  expect(existsSync(from)).toBe(true);
  renameSync(join(top, "unplugged"), usb);
  await openPlace(data).tidy();
  expect(existsSync(from)).toBe(false);
});

test("a Chrome that started during the copy stops the move", async () => {
  let open = false;
  const place = openPlace(data, { copied: () => void (open = true) }), from = place.dir();
  fill(from);
  await expect(place.move(join(top, "new"), () => open)).rejects.toThrow(code("profile-open"));
  expect(place.dir()).toBe(from);
  expect(readdirSync(top)).toEqual(["data"]);
});

test("a folder from before can be taken back after starting with an empty one", async () => {
  const place = openPlace(data), from = place.dir(), away = join(top, "old disk"), fresh = join(top, "fresh");
  fill(from);
  renameSync(from, away);
  place.fresh(fresh);
  await expect(place.move(away)).rejects.toThrow(code("folder-known"));
  expect(readdirSync(away).sort()).toEqual(["1", MARK]);
  place.back(away);
  expect(place.dir()).toBe(away);
  expect(existsSync(fresh)).toBe(true);
  place.back(fresh);
  expect(place.dir()).toBe(fresh);
  expect(() => place.back(data)).toThrow(code("invalid"));
});

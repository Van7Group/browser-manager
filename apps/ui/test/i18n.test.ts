import { afterEach, expect, test } from "vitest";
import { LANGS, plural, setLang, t, type Key } from "../src/i18n/i18n.ts";
import { STRINGS } from "../src/i18n/strings.ts";

afterEach(() => setLang("en"));
const rows = Object.entries(STRINGS) as [Key, readonly string[]][];
const slots = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort().join();

test("every text exists in all four languages with the same blanks", () => {
  const bad = rows.filter(([, r]) => r.length !== LANGS.length || r.some((s) => !s.trim() || slots(s) !== slots(r[0]!)));
  expect(bad).toEqual([]);
});

test("labels have no middle dots, bullets or long dashes", () => {
  expect(rows.filter(([, r]) => r.some((s) => /[·•—–]/.test(s)))).toEqual([]);
});

test("Cyrillic and Latin are not mixed up between languages", () => {
  const cyr = /[а-яіїєґё]/i;
  expect(rows.filter(([, r]) => cyr.test(r[0]!) || cyr.test(r[3]!)).map(([k]) => k)).toEqual([]);
  expect(rows.filter(([, r]) => /[ыэъё]/i.test(r[2]!)).map(([k]) => k)).toEqual([]);
});

test("fills blanks and counts properly", () => {
  setLang("ru");
  expect([1, 3, 5, 11, 21, 22].map((n) => plural("n.profiles", n))).toEqual(["1 профиль", "3 профиля", "5 профилей", "11 профилей", "21 профиль", "22 профиля"]);
  expect(t("p.known", { name: "Видео" })).toBe("Профиль Видео уже есть");
  setLang("ro");
  expect([1, 2, 20].map((n) => plural("n.profiles", n))).toEqual(["1 profil", "2 profiluri", "20 de profiluri"]);
});

test("does not treat a name with special signs as a pattern", () => {
  expect(t("p.known", { name: "$& {name}" })).toContain("$& {name}");
});

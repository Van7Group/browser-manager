import { expect, test } from "vitest";
import { matches } from "../src/list/matches.ts";

const p = { id: 7, email: "anna.work@example.com", note: "Рабочая почта" };

test.each(["anna", "ANNA", " фттф", "рабочая", "hf,jxfz", "#7", "7", "", "anna почта"])("finds the profile by %j", (q) => {
  expect(matches(q, p)).toBe(true);
});
test.each(["bob", "#70", "8", "anna касса"])("does not find it by %j", (q) => {
  expect(matches(q, p)).toBe(false);
});
test("looks into the note shown in the category too", () => {
  expect(matches("обложка", p, "Обложка для видео")).toBe(true);
});
test("understands the Ukrainian layout", () => {
  expect(matches("rb]d", { ...p, email: "x@example.com", note: "Київ" })).toBe(true);
});

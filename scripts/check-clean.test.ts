import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
// @ts-expect-error a plain script without types
import { findings } from "./check-clean.mjs";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bm-clean-"));
  execFileSync("git", ["init", "-q", dir]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const check = (text: string) => {
  writeFileSync(join(dir, "a.txt"), text);
  return (findings(dir) as string[]).length;
};

// The samples are glued together, so that this file itself stays clean.
test.each([
  ["old name", "VA" + "N7_TOKEN"], ["tailnet address", "http://100." + "100.32.75:8080"], ["email", "someone@" + "gmail.com"],
  ["user folder", "C:" + "\\Users\\someone\\x"], ["escaped user folder", "C:" + "\\\\Users\\\\someone"], ["disk", "F:" + "\\projects"], ["slash disk", "F:" + "/projects"],
  ["github key", "gh" + "p_" + "a1".repeat(18)], ["api key", "sk" + "-ant-" + "b2".repeat(12)],
])("finds %s", (_, text) => expect(check(`first\n${text}`)).toBeGreaterThan(0));

test("accepts ordinary text", () => {
  expect(check("anna@example.com x@mail.example.com http://127.0.0.1:8080 100.20.1.1 C:\\Users\\<name> react@19.3.1 task-list half: yes")).toBe(0);
});
test("skips ignored files but not new ones", () => {
  writeFileSync(join(dir, ".gitignore"), "secret.txt\n");
  writeFileSync(join(dir, "secret.txt"), "VA" + "N7");
  expect(findings(dir)).toEqual([]);
  expect(check("VA" + "N7")).toBe(1);
});

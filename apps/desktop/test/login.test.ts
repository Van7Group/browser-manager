import { expect, test } from "vitest";
import { createAutostart } from "../src/login.ts";

test("turns the start with Windows on and off for the real file of the program", () => {
  let on = false;
  const seen: object[] = [];
  const app = {
    getLoginItemSettings: (o: object) => (seen.push(o), { openAtLogin: on }),
    setLoginItemSettings: (o: { openAtLogin: boolean }) => { seen.push(o); on = o.openAtLogin; },
  };
  const login = createAutostart(app, "D:\\Apps\\BrowserManager.exe", true);
  expect(login.get()).toBe(false);
  login.set(true);
  expect(login.get()).toBe(true);
  expect(seen[1]).toEqual({ openAtLogin: true, path: "D:\\Apps\\BrowserManager.exe", args: ["--hidden"] });
});

test("a copy started from sources or with a test folder never touches Windows", () => {
  const app = { getLoginItemSettings: () => { throw new Error("touched"); }, setLoginItemSettings: () => { throw new Error("touched"); } };
  const login = createAutostart(app, "x.exe", false);
  expect(login.get()).toBe(null);
  expect(() => login.set(true)).toThrow(expect.objectContaining({ code: "invalid" }));
});

import { expect, test } from "vitest";
import { createLocalApi, openStore } from "@browser-manager/core";
import { createCallHandler } from "../src/ipc.ts";

const api = () => createLocalApi(openStore(":memory:"), null);
const ours = { ours: true }, foreign = { ours: false };
const handler = () => createCallHandler(api(), (e: { ours: boolean }) => e.ours);

test("passes a call through and returns its value", async () => {
  expect(await handler()(ours, "workspaces", [])).toEqual({ ok: true, value: [{ id: 1, name: "My PC", home: null }] });
});

test("keeps the error code", async () => {
  expect(await handler()(ours, "profile", [99])).toMatchObject({ ok: false, code: "not-found" });
});

test.each(["nope", "onChange", "constructor", "toString", "__proto__", 7, null])("refuses the unknown method %s", async (method) => {
  expect(await handler()(ours, method, [])).toMatchObject({ ok: false, code: "invalid" });
});

test("refuses arguments that are not a list", async () => {
  expect(await handler()(ours, "workspaces", "x")).toMatchObject({ ok: false, code: "invalid" });
});

test("refuses a sender that is not our window", async () => {
  const call = handler();
  expect(await call(foreign, "createWorkspace", ["Bad"])).toMatchObject({ ok: false, code: "invalid" });
  expect(await call(ours, "workspaces", [])).toMatchObject({ value: [{ name: "My PC" }] });
});

test("does not show inner details of an unexpected error", async () => {
  const broken = { ...api(), workspaces: async () => { throw new Error("C:\\secret\\path"); } };
  const result = await createCallHandler(broken, () => true)(ours, "workspaces", []);
  expect(result).toMatchObject({ ok: false, code: "failed" });
  expect(JSON.stringify(result)).not.toContain("secret");
});

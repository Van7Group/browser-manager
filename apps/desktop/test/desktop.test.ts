import { expect, test, vi } from "vitest";
import { createLocalApi, openStore } from "@browser-manager/core";
import { createDesktop, guardRemoval } from "../src/desktop.ts";

test("an open profile and its workspace are not deleted", async () => {
  const api = createLocalApi(openStore(":memory:"), null);
  const second = await api.createWorkspace("Second");
  const p = await api.createProfile({ workspaceId: second.id, email: "anna@example.com" });
  let open = true;
  const remove = guardRemoval(api, { inUse: (id) => open && id === p.id });
  await expect(remove("profile", p.id)).rejects.toMatchObject({ code: "profile-open" });
  await expect(remove("workspace", second.id)).rejects.toMatchObject({ code: "profile-open" });
  expect(await api.workspaces()).toHaveLength(2);
  open = false;
  await remove("workspace", second.id);
  expect(await api.workspaces()).toHaveLength(1);
});

function parts() {
  const known = [1, 2], trash = vi.fn(async (_: string) => {}), copyData = vi.fn((_: string) => {});
  const state = { moving: false, open: new Set<number>(), file: "D:\\copy.db" as string | null };
  const desktop = createDesktop({
    place: { isMoving: () => state.moving, dir: () => "D:\\profiles", strays: async (ids: number[]) => [2, 7].filter((id) => !ids.includes(id)).map((id) => ({ id, name: "", used: 1 })) },
    chrome: { inUse: (id: number) => state.open.has(id) }, link: {}, agents: {}, adblock: {}, updates: {}, autostart: {},
    profileIds: async () => known, trash, copyData, askFile: async () => state.file,
  } as unknown as Parameters<typeof createDesktop>[0]);
  return { desktop, state, trash, copyData };
}

test("only a folder without a profile goes to the recycle bin", async () => {
  const { desktop, state, trash } = parts();
  expect((await desktop.oldFolders()).map((f) => f.id)).toEqual([7]);
  for (const id of [2, 8, "7\\..\\2"]) await expect(desktop.trashFolder(id as number)).rejects.toMatchObject({ code: "invalid" });
  state.open.add(7);
  await expect(desktop.trashFolder(7)).rejects.toMatchObject({ code: "profile-open" });
  state.open.clear();
  state.moving = true;
  await expect(desktop.trashFolder(7)).rejects.toMatchObject({ code: "moving" });
  expect(trash).not.toHaveBeenCalled();
  state.moving = false;
  await desktop.trashFolder(7);
  expect(trash.mock.calls).toEqual([["D:\\profiles\\7"]]);
});

test("a copy of the data goes where the person says", async () => {
  const { desktop, state, copyData } = parts();
  expect(await desktop.saveCopy()).toBe(true);
  expect(copyData).toHaveBeenCalledWith("D:\\copy.db");
  state.file = null;
  expect(await desktop.saveCopy()).toBe(false);
  expect(copyData).toHaveBeenCalledTimes(1);
});

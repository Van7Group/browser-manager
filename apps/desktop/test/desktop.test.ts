import { expect, test } from "vitest";
import { createLocalApi, openStore } from "@browser-manager/core";
import { guardRemoval } from "../src/desktop.ts";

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

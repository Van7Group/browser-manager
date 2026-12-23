import { describe, expect, test } from "vitest";
import type { Api, ChangeScope } from "../src/types.ts";

/** The same checks for every source of data: this PC now, a hub or another PC later. */
export function runApiContract(name: string, make: () => Promise<Api>): void {
  describe(`${name}: api contract`, () => {
    test("goes the whole way from a workspace to a deleted profile", async () => {
      const api = await make();
      const ws = await api.createWorkspace("Laptop");
      const folder = await api.createFolder({ name: "Work" });
      const cat = await api.createCategory({ name: "Mail", folderId: folder.id });
      const p = await api.createProfile({ workspaceId: ws.id, email: "anna@example.com", note: "main", categoryIds: [cat.id] });
      await api.setCategoryNote(p.id, cat.id, "inside");
      await api.setCategoryColor(p.id, cat.id, "#4f83cc");
      const fields = [{ name: "Password", value: "demo-secret", secret: true }];
      const credId = await api.saveCred({ profileId: p.id, categoryId: cat.id, label: "Main", fields });

      expect((await api.workspaces()).map((w) => w.name)).toContain("Laptop");
      expect(await api.profiles(ws.id)).toMatchObject([{ id: p.id, email: "anna@example.com", note: "main", categoryIds: [cat.id] }]);
      expect(await api.categoryView(cat.id)).toMatchObject([{ profileId: p.id, note: "inside", color: "#4f83cc" }]);
      expect(await api.creds(p.id)).toEqual([{ id: credId, profileId: p.id, categoryId: cat.id, label: "Main", fields }]);
      expect(await api.credSummary()).toContainEqual({ profileId: p.id, categoryId: cat.id });

      await api.remove("profile", p.id);
      expect(await api.profiles(ws.id)).toEqual([]);
      expect(await api.categoryView(cat.id)).toEqual([]);
      expect(await api.credSummary()).toEqual([]);
    });

    test("reports each change once and stops when asked", async () => {
      const api = await make();
      const seen: ChangeScope[] = [];
      const stop = api.onChange((s) => seen.push(s));
      const ws = (await api.workspaces())[0]!.id;
      const p = await api.createProfile({ workspaceId: ws, email: "a@example.com" });
      const c = await api.createCategory({ name: "Mail" });
      await api.assign(ws, c.id, [p.id]);
      await api.createNote({ workspaceId: ws, title: "x" });
      await api.saveCred({ profileId: p.id, categoryId: null, label: "x", fields: [] });
      await api.updateSettings({ theme: "nord" });
      await api.remove("profile", p.id);
      await api.profiles(ws);
      expect(seen).toEqual(["profiles", "categories", "profiles", "notes", "creds", "settings", "all"]);
      stop();
      await api.createProfile({ workspaceId: ws, email: "b@example.com" });
      expect(seen).toHaveLength(7);
    });

    test("keeps the error code and reports no change on failure", async () => {
      const api = await make();
      const p = await api.createProfile({ workspaceId: (await api.workspaces())[0]!.id, email: "a@example.com", note: "text" });
      let changes = 0;
      api.onChange(() => changes++);
      await expect(api.updateProfile(p.id, { note: "" })).rejects.toMatchObject({ code: "note-clear-confirm" });
      await expect(api.profile(9999)).rejects.toMatchObject({ code: "not-found" });
      await expect(api.createProfile({ workspaceId: p.workspaceId, email: "" })).rejects.toMatchObject({ code: "invalid" });
      expect(changes).toBe(0);
    });

    test("orders profiles separately in the list and in a category", async () => {
      const api = await make();
      const ws = (await api.workspaces())[0]!.id;
      const c = await api.createCategory({ name: "Mail" });
      const a = await api.createProfile({ workspaceId: ws, email: "a@example.com", categoryIds: [c.id] });
      const b = await api.createProfile({ workspaceId: ws, email: "b@example.com", categoryIds: [c.id] });
      await api.reorderProfiles([a.id, b.id]);
      await api.reorderInCategory(c.id, [b.id, a.id]);
      expect((await api.profiles(ws)).map((p) => p.id)).toEqual([a.id, b.id]);
      expect((await api.categoryView(c.id)).map((v) => v.profileId)).toEqual([b.id, a.id]);
    });

    test("remembers settings and changes only those given", async () => {
      const api = await make();
      await api.updateSettings({ theme: "nord", compact: true });
      await api.updateSettings({ compact: false });
      expect(await api.settings()).toEqual({ theme: "nord", compact: false });
    });
  });
}

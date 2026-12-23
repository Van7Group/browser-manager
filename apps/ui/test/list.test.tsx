// @vitest-environment jsdom
import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Boundary } from "../src/app/Boundary.tsx";
import { makeApi, makeDesktop, openCategory, row, rows, seed, show } from "./setup.tsx";

test("shows the general note in the whole list and the category note inside the category", async () => {
  const { api, real } = makeApi();
  await seed(real);
  const { user } = await show(api);
  expect(row("anna").querySelector(".note")!.textContent).toBe("общая заметка");
  await openCategory(user, "Видео");
  await waitFor(() => expect(row("anna").querySelector(".note")!.textContent).toBe("заметка для видео"));
  expect(row("bob").querySelector(".note")!.className).toContain("blank");
});

test("search understands a wrong layout and a number", async () => {
  const { api, real } = makeApi();
  const { bob } = await seed(real);
  const { user } = await show(api);
  const box = screen.getByRole("textbox", { name: "Почта или заметка" });
  await user.type(box, "фттф");
  expect(rows()).toEqual(["anna"]);
  await user.clear(box);
  await user.type(box, `#${bob.id}`);
  expect(rows()).toEqual(["bob"]);
});

function drag(from: HTMLElement, to: HTMLElement) {
  const dataTransfer = { effectAllowed: "", setData() {} };
  for (const [type, at] of [["dragStart", from], ["dragOver", to], ["drop", to], ["dragEnd", from]] as const) {
    fireEvent(at, createEvent[type](at, { dataTransfer }));
  }
}

test("dragging inside a category changes only the order of that category", async () => {
  const { api, real, called } = makeApi();
  const { video, anna, bob, cora } = await seed(real);
  const { user } = await show(api);
  const general = rows();
  await openCategory(user, "Видео");
  await waitFor(() => expect(rows()).toEqual(["cora", "bob", "anna"]));
  drag(row("anna"), row("cora"));
  await waitFor(() => expect(rows()).toEqual(["anna", "cora", "bob"]));
  expect(called("reorderInCategory")).toEqual([[video.id, [anna.id, cora.id, bob.id]]]);
  expect(called("reorderProfiles")).toEqual([]);
  await user.click(screen.getByRole("button", { name: /^Все профили/ }));
  expect(rows()).toEqual(general);
});

test("dragging in the whole list keeps the category order", async () => {
  const { api, real, called } = makeApi();
  await seed(real);
  await show(api);
  expect(rows()).toEqual(["anna", "bob", "cora"]);
  drag(row("cora"), row("anna"));
  await waitFor(() => expect(rows()).toEqual(["cora", "anna", "bob"]));
  expect(called("reorderInCategory")).toEqual([]);
});

test("still opens when something changes during the first load", async () => {
  const { api, real } = makeApi();
  await seed(real);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let first = true;
  const slow = new Proxy(api, {
    get: (target, name: keyof typeof api) => name !== "folders" ? target[name] : async () => {
      if (first) {
        first = false;
        await held;
      }
      return target.folders();
    },
  });
  const shown = show(slow);
  await waitFor(() => expect(first).toBe(false));
  await real.createProfile({ workspaceId: 1, email: "early@example.com" });
  await new Promise((done) => setTimeout(done, 30));
  release();
  await shown;
  await waitFor(() => expect(rows()).toContain("early"));
});

test("an unexpected failure leaves a way out instead of an empty window", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const close = vi.fn();
  const Broken = () => { throw new Error("boom"); };
  render(<Boundary close={close}><Broken /></Boundary>);
  fireEvent.click(screen.getAllByRole("button").at(-1)!);
  expect(close).toHaveBeenCalled();
  quiet.mockRestore();
});

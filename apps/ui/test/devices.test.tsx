// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { LANGS } from "../src/i18n/i18n.ts";
import { allWords } from "../src/settings/words.ts";
import { fails, makeApi, makeDesktop, row, seed, show } from "./setup.tsx";

async function devices(desktop = makeDesktop(), master = true) {
  const { api, store } = makeApi();
  await seed(api);
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Устройства" }));
  await screen.findByText("DESK");
  return { user, desktop, api, store };
}
const press = (name: string) => screen.getByRole("button", { name });
/** The seeded workspace belongs to another computer. */
async function foreign(desktop = makeDesktop()) {
  const { api, store } = makeApi();
  await seed(api);
  store.db.prepare("UPDATE workspaces SET home = ?").run("b".repeat(32));
  const { user } = await show(api, desktop);
  desktop.setLink({ role: "guest", names: { ["b".repeat(32)]: "LAPTOP" } });
  return { user, desktop };
}

test("there are 64 different words in every language", () => {
  expect(allWords).toHaveLength(LANGS.length);
  for (const list of allWords) expect([list.length, new Set(list).size]).toEqual([64, 64]);
});

test("the first computer shows a code and its address, then the words, and lets in only by the button", async () => {
  const { user, desktop } = await devices();
  await user.click(press("Добавить компьютер"));
  expect(await screen.findByText("ABCD EFGH")).toBeTruthy();
  expect(screen.getByText("192.168.1.5:17820")).toBeTruthy();
  desktop.setLink({ code: null, asking: { name: "LAPTOP", words: [0, 1, 2] } });
  expect(screen.getByText("лодка, берег, лампа")).toBeTruthy();
  expect(screen.getByText(/0 · 1 · 2/)).toBeTruthy();
  expect(desktop.linkAllow).not.toHaveBeenCalled();
  await user.click(press("Отклонить"));
  expect(desktop.linkAllow).toHaveBeenCalledWith(false);
});

test("the second computer enters the address and the code, sees the same words and can stop", async () => {
  const { user, desktop } = await devices();
  await user.click(press("Подключиться по коду"));
  desktop.linkJoin.mockImplementationOnce(fails("code-wrong"));
  await user.type(screen.getByLabelText("Адрес первого компьютера"), "192.168.1.9");
  await user.type(screen.getByLabelText("Код"), "abcd efgh{Enter}");
  expect(desktop.linkJoin).toHaveBeenCalledWith("192.168.1.9", "ABCD EFGH");
  expect(await screen.findByText(/Код не подошёл/)).toBeTruthy();
  desktop.linkJoin.mockImplementationOnce(() => new Promise(() => {}));
  await user.click(press("Подключиться"));
  desktop.setLink({ waiting: { name: "OFFICE", words: [0, 1, 2] } });
  expect(await screen.findByText("лодка, берег, лампа")).toBeTruthy();
  await user.click(press("Слова отличаются, отменить"));
  await waitFor(() => expect(desktop.linkCancel).toHaveBeenCalled());
});

test("a connected computer is disconnected only after a question", async () => {
  const { user, desktop } = await devices();
  desktop.setLink({ role: "host", devices: [{ id: "x", name: "LAPTOP", online: true }] });
  await user.click(press("Отключить"));
  expect(desktop.linkForget).not.toHaveBeenCalled();
  await user.click(screen.getAllByRole("button", { name: "Отключить" }).at(-1)!);
  await waitFor(() => expect(desktop.linkForget).toHaveBeenCalledWith("x"));
});

test("profiles of another computer are only shown, and can be moved here", async () => {
  const { user, desktop } = await foreign();
  expect(await screen.findByText(/открываются на «LAPTOP»/)).toBeTruthy();
  expect(row("anna").textContent).toContain("На другом ПК");
  await user.click(press("Перенести сюда"));
  await user.click(screen.getAllByRole("button", { name: "Перенести сюда" }).at(-1)!);
  await waitFor(() => expect(desktop.takeWorkspace).toHaveBeenCalledWith(1));
  expect(desktop.takeWorkspace).toHaveBeenCalledTimes(1);
});

test("a silent home is left only after a second, plain warning", async () => {
  const { user, desktop } = await foreign();
  desktop.takeWorkspace.mockImplementationOnce(fails("other-offline"));
  await user.click(await screen.findByRole("button", { name: "Перенести сюда" }));
  await user.click(screen.getAllByRole("button", { name: "Перенести сюда" }).at(-1)!);
  expect(await screen.findByText(/останутся на нём отдельной группой/)).toBeTruthy();
  expect(desktop.takeWorkspace).toHaveBeenCalledTimes(1);
  await user.click(press("Всё равно перенести"));
  await waitFor(() => expect(desktop.takeWorkspace).toHaveBeenLastCalledWith(1, true));
});

test("while files are coming the button says so", async () => {
  const { api } = makeApi(), desktop = makeDesktop(), { anna } = await seed(api);
  await show(api, desktop);
  desktop.setLink({ fetching: [anna.id] });
  expect(row("anna").textContent).toContain("Загружаю");
});

test("disconnecting warns about files that are still on the other computer", async () => {
  const { user, desktop } = await devices();
  desktop.setLink({ role: "guest", devices: [{ id: "x", name: "OFFICE", online: true }], unfetched: 2, failed: [7] });
  expect(screen.getByText(/Не удалось отправить: № 7/)).toBeTruthy();
  await user.click(press("Отключить"));
  expect(await screen.findByText(/ещё не открыто: 2/)).toBeTruthy();
});

test("a used up code offers a new one", async () => {
  const { user, desktop } = await devices();
  desktop.setLink({ role: "host", code: { code: "ABCD EFGH", until: 0 } });
  await user.click(press("Новый код"));
  expect(desktop.linkCode).toHaveBeenCalled();
});

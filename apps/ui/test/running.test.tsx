// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { fails, makeApi, makeDesktop, row, rows, seed, show } from "./setup.tsx";

const button = (name: string, text: string) => within(row(name)).getByRole<HTMLButtonElement>("button", { name: text });

test("opens a profile from the list and shows every step", async () => {
  const { api } = makeApi(), { anna } = await seed(api), desktop = makeDesktop();
  const { user } = await show(api, desktop);
  await user.click(button("anna", "Открыть"));
  expect(desktop.openProfile).toHaveBeenCalledWith(anna.id);
  desktop.now([{ id: anna.id, state: "opening" }]);
  expect(button("anna", "Открываю").disabled).toBe(true);
  desktop.now([{ id: anna.id, state: "open" }]);
  expect(row("anna").querySelector(".ava.live")).toBeTruthy();
  await user.click(button("anna", "Закрыть"));
  expect(desktop.closeProfile).toHaveBeenCalledWith(anna.id);
});

test.each([
  ["chrome-missing", "На этом компьютере нет Google Chrome. Установите его и попробуйте снова."],
  ["folder-missing", "Папка с профилями не найдена. Подключите диск или выберите папку в настройках."],
  ["chrome-asks", "Chrome не закрылся. Возможно, он ждёт ответа в своём окне."],
] as const)("explains %s", async (code, text) => {
  const { api } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  desktop.openProfile.mockImplementation(fails(code));
  const { user } = await show(api, desktop);
  await user.click(button("anna", "Открыть"));
  expect(await screen.findByText(text)).toBeTruthy();
});

test("storage page shows the folder and moves it", async () => {
  const { api } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Хранение" }));
  expect(await screen.findByText("D:\\Browser Manager\\profiles")).toBeTruthy();
  expect(screen.getByText("Профили 18 ГБ, свободно на диске 412 ГБ")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Выбрать" }));
  expect(desktop.movePlace).toHaveBeenCalledWith();
  expect(await screen.findByText("Папка с профилями выбрана")).toBeTruthy();
});

test("an empty folder instead of a lost one is made only after a question", async () => {
  const { api } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  Object.assign(desktop.place$, { ok: false, used: null, free: null });
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Хранение" }));
  await user.click(await screen.findByRole("button", { name: "Начать с пустой папки" }));
  expect(desktop.movePlace).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Выбрать пустую папку" }));
  expect(desktop.movePlace).toHaveBeenCalledWith({ fresh: true });
});

test("start with Windows and the tray are switched in settings", async () => {
  const { api, called } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Общие" }));
  await user.click(await screen.findByRole("switch", { name: "Запускать вместе с Windows" }));
  expect(desktop.setAutostart).toHaveBeenCalledWith(true);
  const tray = screen.getByRole("switch", { name: "Сворачивать к часам" });
  expect(tray.getAttribute("aria-checked")).toBe("true");
  await user.click(tray);
  expect(called("updateSettings").at(-1)).toEqual([{ tray: false }]);
});

test("asks before going back to a folder with former profiles", async () => {
  const { api } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  desktop.movePlace.mockImplementationOnce(fails("folder-known"));
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Хранение" }));
  await user.click(await screen.findByRole("button", { name: "Выбрать" }));
  await user.click(await screen.findByRole("button", { name: "Перейти к ним" }));
  expect(desktop.movePlace).toHaveBeenLastCalledWith({ back: true });
});

const storage = async (desktop = makeDesktop()) => {
  const { api } = makeApi();
  await seed(api);
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Хранение" }));
  return { user, desktop };
};

test("a copy of the data is saved, and nothing is said when the person changed their mind", async () => {
  const { user, desktop } = await storage();
  desktop.saveCopy.mockResolvedValueOnce(false);
  await user.click(screen.getByRole("button", { name: "Сохранить копию" }));
  expect(screen.queryByText("Копия сохранена")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Сохранить копию" }));
  expect(await screen.findByText("Копия сохранена")).toBeTruthy();
});

test("folders without a profile are shown and go to the recycle bin only after a question", async () => {
  const desktop = makeDesktop();
  desktop.oldFolders.mockResolvedValueOnce([{ id: 7, name: "old@example.com", used: 3e9 }, { id: 9, name: "", used: 5e6 }]).mockResolvedValue([{ id: 9, name: "", used: 5e6 }]);
  const { user } = await storage(desktop);
  expect(await screen.findByText("old@example.com")).toBeTruthy();
  expect(screen.getByText("Папка 7, 3 ГБ")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Удалить: old@example.com" }));
  expect(desktop.trashFolder).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "В корзину" }));
  expect(desktop.trashFolder).toHaveBeenCalledWith(7);
  await waitFor(() => expect(screen.queryByText("old@example.com")).toBeNull());
  expect(screen.getByText("Папка 9, 5 МБ")).toBeTruthy();
});

test("without such folders there is nothing about them", async () => {
  await storage();
  await screen.findByText("Профили 18 ГБ, свободно на диске 412 ГБ");
  expect(screen.queryByText("Папки без профиля")).toBeNull();
});

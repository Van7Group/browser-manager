// @vitest-environment jsdom
// Everyday habits: notes, colors, passwords and lists are changed right where they are seen. They must not get lost.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { saveAll } from "../src/app/state.tsx";
import { generate } from "../src/sidebar/Generator.tsx";
import { fails, makeApi, makeDesktop, openCategory, row, rows, seed, show } from "./setup.tsx";

const dora = ["dora", "gmail.com"].join("@");
const start = async (desktop = makeDesktop()) => {
  const made = makeApi(), things = await seed(made.real), { user, bm } = await show(made.api, desktop);
  return { ...made, ...things, user, bm, desktop };
};
const note = (name: string) => within(row(name)).getByRole("button", { name: `Заметка ${name}@example.com` });
const noteBox = (name: string) => within(row(name)).getByRole("textbox");

test("a note is changed in its line: Enter saves, Esc takes back, an empty one is cleared without questions", async () => {
  const { user, real, anna } = await start();
  await user.click(note("anna"));
  await user.clear(noteBox("anna"));
  await user.type(noteBox("anna"), "одна{Shift>}{Enter}{/Shift}две{Enter}");
  await waitFor(() => expect(note("anna").textContent).toBe("одна\nдве"));
  expect((await real.profile(anna.id)).note).toBe("одна\nдве");
  await user.click(note("anna"));
  await user.type(noteBox("anna"), "xx{Escape}");
  expect(note("anna").textContent).toBe("одна\nдве");
  await user.click(note("anna"));
  await user.clear(noteBox("anna"));
  await user.click(screen.getByRole("textbox", { name: "Почта или заметка" }));
  await waitFor(async () => expect((await real.profile(anna.id)).note).toBe(""));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a note that could not be saved stays in the field, and the closing window waits for it", async () => {
  const { user, real, anna } = await start();
  const broken = vi.spyOn(real, "updateProfile").mockImplementation(fails("invalid"));
  await user.click(note("anna"));
  await user.type(noteBox("anna"), " ещё");
  expect(await saveAll()).toBe(false);
  expect((noteBox("anna") as HTMLTextAreaElement).value).toBe("общая заметка ещё");
  broken.mockRestore();
  expect(await saveAll()).toBe(true);
  expect((await real.profile(anna.id)).note).toBe("общая заметка ещё");
});

test("inside a category its own note is changed, the general one stays", async () => {
  const { user, real, anna, video } = await start();
  await openCategory(user, "Видео");
  await waitFor(() => expect(note("anna").textContent).toBe("заметка для видео"));
  await user.click(note("anna"));
  await user.type(noteBox("anna"), "!{Enter}");
  await waitFor(async () => expect((await real.categoryView(video.id)).find((v) => v.profileId === anna.id)!.note).toBe("заметка для видео!"));
  expect((await real.profile(anna.id)).note).toBe("общая заметка");
});

const square = (name: string) => within(row(name)).getByRole("button", { name: new RegExp(`^Цвет ${name}@`) });
test("17 colors; a category shows the general color until it has its own; one color can be shown alone", async () => {
  const { user, real, anna, bob, video } = await start();
  await user.click(square("anna"));
  expect(screen.getAllByRole("menuitem")).toHaveLength(18);
  await user.click(screen.getByRole("menuitem", { name: "#22c55e" }));
  await waitFor(async () => expect((await real.profile(anna.id)).color).toBe("#22c55e"));
  await openCategory(user, "Видео");
  await waitFor(() => expect(row("anna").className).toContain("painted"));
  await user.click(square("bob"));
  await user.click(screen.getByRole("menuitem", { name: "#ef4444" }));
  await waitFor(() => expect(row("bob").className).toContain("painted"));
  expect((await real.profile(bob.id)).color).toBe("");
  expect((await real.categoryView(video.id)).find((v) => v.profileId === bob.id)!.color).toBe("#ef4444");
  fireEvent.contextMenu(square("bob"));
  expect(rows()).toEqual(["bob"]);
  await user.click(screen.getByRole("button", { name: "Показать все" }));
  expect(rows()).toHaveLength(3);
  fireEvent.click(row("anna"), { ctrlKey: true });
  expect(rows()).toEqual(["anna"]);
});

test("the key is only inside a category and opens all its sets, changed and saved together", async () => {
  const { user, real, anna, video } = await start();
  expect(screen.queryByRole("button", { name: "Пароли anna@example.com" })).toBeNull();
  await openCategory(user, "Видео");
  await user.click(await screen.findByRole("button", { name: "Пароли anna@example.com" }));
  const password = await screen.findByRole("textbox", { name: "Пароль" });
  expect(password.className).toContain("dots-text");
  await user.click(screen.getByRole("button", { name: "Показать Пароль" }));
  expect(screen.getByRole("textbox", { name: "Пароль" }).className).not.toContain("dots-text");
  await user.type(screen.getByRole("textbox", { name: "Логин" }), "2");
  await user.click(screen.getByRole("button", { name: "Добавить набор" }));
  await user.type(screen.getAllByRole("textbox", { name: "Логин" })[1]!, "second");
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await real.creds(anna.id)).map((c) => [c.categoryId, c.label, c.fields[0]!.value])).toEqual([[video.id, "Основной", "anna2"], [video.id, "Набор 2", "second"]]);
});

test("a deleted set goes only after saving, and leaving with changes asks", async () => {
  const { user, real, anna, video } = await start();
  await real.saveCred({ profileId: anna.id, categoryId: video.id, label: "Второй", fields: [] });
  await openCategory(user, "Видео");
  await user.click(await screen.findByRole("button", { name: "Пароли anna@example.com" }));
  await user.click((await screen.findAllByRole("button", { name: "Удалить набор" }))[0]!);
  await user.click(screen.getByRole("button", { name: "Удалить" }));
  expect(await real.creds(anna.id)).toHaveLength(2);
  await user.keyboard("{Escape}");
  expect(screen.getByText("Закрыть без сохранения?")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Отмена" }));
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(async () => expect(await real.creds(anna.id)).toHaveLength(1));
});

test("a click on the email edits and deletes a profile, after one question", async () => {
  const { user, real, bob } = await start();
  await user.click(within(row("bob")).getByText("bob@example.com"));
  const name = screen.getByLabelText("Почта или название");
  await user.clear(name);
  await user.type(name, "bobby@example.com{Enter}");
  await waitFor(() => expect(rows()).toContain("bobby"));
  await user.click(screen.getByText("bobby@example.com"));
  await user.click(screen.getByRole("button", { name: "Удалить" }));
  await user.click(screen.getAllByRole("button", { name: "Удалить" }).at(-1)!);
  await waitFor(() => expect(rows()).toEqual(["anna", "cora"]));
  await expect(real.profile(bob.id)).rejects.toMatchObject({ code: "not-found" });
});

test("a new profile: the type follows the address, the same address is refused", async () => {
  const { user, real } = await start();
  await user.click(screen.getByRole("button", { name: "Новый профиль" }));
  await user.type(screen.getByLabelText("Почта или название"), "anna@example.com{Enter}");
  expect(await screen.findByText("Профиль anna@example.com уже есть")).toBeTruthy();
  expect((screen.getByLabelText("Тип аккаунта") as HTMLSelectElement).value).toBe("data");
  await user.clear(screen.getByLabelText("Почта или название"));
  await user.type(screen.getByLabelText("Почта или название"), dora);
  expect((screen.getByLabelText("Тип аккаунта") as HTMLSelectElement).value).toBe("google");
  await user.keyboard("{Enter}");
  await waitFor(async () => expect((await real.profiles(1)).find((p) => p.email === dora)?.kind).toBe("google"));
});

test("inside a category the button chooses its profiles", async () => {
  const { user, real, cora, mail } = await start();
  await openCategory(user, "Почта");
  await user.click(screen.getByRole("button", { name: "Назначить профили" }));
  await user.click(screen.getByRole("checkbox", { name: /cora/ }));
  await user.click(screen.getByRole("button", { name: /^Сохранить/ }));
  await waitFor(async () => expect((await real.profile(cora.id)).categoryIds).toContain(mail.id));
});

test("categories without a folder live in one group, a menu moves and deletes them", async () => {
  const { user, real, mail } = await start();
  const work = await real.createFolder({ name: "Работа" });
  const side = document.querySelector<HTMLElement>(".side-scroll")!;
  await user.click(within(side).getByRole("button", { name: /^Все сервисы/ }));
  expect(within(side).queryByText("Почта")).toBeNull();
  await user.click(within(side).getByRole("button", { name: /^Все сервисы/ }));
  fireEvent.contextMenu(within(side).getByText("Почта"));
  await user.click(screen.getByRole("menuitem", { name: /Работа/ }));
  await waitFor(async () => expect((await real.categories()).find((c) => c.id === mail.id)!.folderId).toBe(work.id));
  fireEvent.contextMenu(await within(side).findByText("Почта"));
  await user.click(screen.getByRole("menuitem", { name: "Удалить" }));
  await user.click(screen.getByRole("button", { name: "Удалить" }));
  await waitFor(async () => expect(await real.categories()).toHaveLength(1));
});

test("a note is written right on the page, colored, pinned and deleted there", async () => {
  const { user, real } = await start();
  await user.click(screen.getByRole("button", { name: /^Заметки/ }));
  await user.type(screen.getByRole("textbox", { name: "Заголовок" }), "План");
  await user.type(screen.getByRole("textbox", { name: "Текст" }), "дела{Control>}{Enter}{/Control}");
  await screen.findByText("План");
  await user.click(screen.getByRole("button", { name: "Закрепить" }));
  await waitFor(async () => expect((await real.notes(1))[0]!.pinned).toBe(true));
  await user.click(screen.getByText("План"));
  await user.type(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Текст" }), " и ещё");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Сохранить" }));
  await waitFor(async () => expect((await real.notes(1))[0]!.body).toBe("дела и ещё"));
  await user.click(screen.getByRole("button", { name: "Удалить" }));
  await user.click(screen.getAllByRole("button", { name: "Удалить" }).at(-1)!);
  await waitFor(async () => expect(await real.notes(1)).toEqual([]));
});

test("the generator is in the sidebar and keeps the length", async () => {
  const { user } = await start();
  await user.click(screen.getByRole("button", { name: "Генератор паролей" }));
  await user.click(screen.getByRole("button", { name: "Создать" }));
  expect((screen.getByRole("textbox", { name: "Генератор паролей" }) as HTMLInputElement).value).toHaveLength(16);
  for (const n of [8, 64]) expect(generate(n)).toHaveLength(n);
});

test("nothing that was not asked for is offered", async () => {
  const { user } = await start();
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  const names = within(screen.getByRole("navigation", { name: "Настройки" })).getAllByRole("button").map((b) => b.textContent);
  expect(names).toEqual(["Общие", "Оформление", "Хранение", "Устройства", "ИИ-агенты", "О программе"]);
});

test("a key is marked only where this very category has passwords", async () => {
  const { user, real, anna, mail } = await start();
  const key = (name: string) => screen.getByRole("button", { name: `Пароли ${name}@example.com` });
  await openCategory(user, "Видео");
  await waitFor(() => expect(key("anna").className).toContain("has"));
  expect(key("bob").className).not.toContain("has");
  await openCategory(user, "Почта");
  await waitFor(() => expect(key("anna").className).not.toContain("has"));
  await real.saveCred({ profileId: anna.id, categoryId: mail.id, label: "x", fields: [] });
  await user.click(screen.getByRole("button", { name: "Обновить" }));
  await waitFor(() => expect(key("anna").className).toContain("has"));
});

test("workspaces are switched, made, renamed and deleted by visible buttons", async () => {
  const { user, real } = await start();
  await user.click(screen.getByRole("button", { name: "Новая область" }));
  await user.type(screen.getByRole("textbox", { name: "Название" }), "Ноут{Enter}");
  await waitFor(() => expect((screen.getByRole("combobox") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Ноут"));
  await user.click(screen.getByRole("button", { name: "Удалить область" }));
  await user.click(screen.getByRole("button", { name: "Удалить" }));
  await waitFor(async () => expect(await real.workspaces()).toHaveLength(1));
  expect(await screen.findByText("anna@example.com")).toBeTruthy();
});

test("a profile without a picture shows two letters", async () => {
  await start();
  expect(row("anna").querySelector(".ava")!.textContent).toBe("AN");
});

test("while passwords are on their way the window says so", async () => {
  const { user, real } = await start();
  let give = () => {};
  const all = await real.creds(1), slow = vi.spyOn(real, "creds").mockImplementation(() => new Promise((done) => { give = () => done(all); }));
  await openCategory(user, "Видео");
  await user.click(await screen.findByRole("button", { name: "Пароли bob@example.com" }));
  expect(screen.getByText("Загружаю…")).toBeTruthy();
  give();
  await waitFor(() => expect(screen.getByRole("button", { name: "Сохранить" })).toBeTruthy());
  slow.mockRestore();
});

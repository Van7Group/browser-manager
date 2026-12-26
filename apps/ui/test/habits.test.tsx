// @vitest-environment jsdom
// Everyday habits: notes, colors, passwords and lists are changed right where they are seen. They must not get lost.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppError } from "@browser-manager/core";
import { expect, test, vi } from "vitest";
import { App } from "../src/app/App.tsx";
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
  await user.click(screen.getByRole("menuitem", { name: "Зелёный" }));
  await waitFor(async () => expect((await real.profile(anna.id)).color).toBe("#22c55e"));
  await openCategory(user, "Видео");
  await waitFor(() => expect(row("anna").className).toContain("painted"));
  await user.click(square("bob"));
  await user.click(screen.getByRole("menuitem", { name: "Красный" }));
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

test("choosing profiles for a category shows which are open right now, and the second press of \"all\" takes the marks off", async () => {
  const { api } = makeApi(), { anna, bob } = await seed(api), desktop = makeDesktop();
  const { user } = await show(api, desktop);
  await openCategory(user, "Почта");
  await user.click(screen.getByRole("button", { name: "Назначить профили" }));
  const dialog = within(await screen.findByRole("dialog")), line = (name: string) => dialog.getByText(`${name}@example.com`).closest("label")!;
  expect(dialog.queryByText("Открыт")).toBeNull();
  desktop.now([{ id: anna.id, state: "open" }, { id: bob.id, state: "opening" }]);
  expect(within(line("anna")).getByText("Открыт")).toBeTruthy();
  expect(within(line("bob")).queryByText("Открыт")).toBeNull();
  desktop.now([]);
  expect(dialog.queryByText("Открыт")).toBeNull();
  const marks = () => dialog.getAllByRole<HTMLInputElement>("checkbox").map((c) => c.checked);
  await user.click(dialog.getByRole("button", { name: "Отметить всё" }));
  expect(marks()).toEqual([true, true, true]);
  await user.click(dialog.getByRole("button", { name: "Снять всё" }));
  expect(marks()).toEqual([false, false, false]);
});

test("the notice about a new version names it and the present one", async () => {
  const { api } = makeApi(), desktop = makeDesktop();
  await seed(api);
  desktop.updates.mockResolvedValue({ configured: true, version: "1.2.50", installed: true, latest: { version: "1.2.51", notes: "" }, progress: null });
  await show(api, desktop);
  expect(await screen.findByText("Вышла версия 1.2.51. У вас 1.2.50.")).toBeTruthy();
});

test("a new note half written is still there after a look elsewhere, and only in its own workspace", async () => {
  localStorage.clear();
  const { user, real } = await start();
  await real.createWorkspace("Вторая");
  const notes = () => user.click(screen.getByRole("button", { name: /^Заметки/ })), body = () => screen.getByRole("textbox", { name: "Текст" }) as HTMLTextAreaElement;
  await notes();
  await user.type(body(), "черновик");
  await openCategory(user, "Почта");
  await notes();
  expect(body().value).toBe("черновик");
  await waitFor(() => expect(screen.getByRole("option", { name: "Вторая" })).toBeTruthy());
  await user.selectOptions(screen.getByRole("combobox"), "Вторая");
  await notes();
  expect(body().value).toBe("");
  await user.selectOptions(screen.getByRole("combobox"), screen.getAllByRole("option")[0]!);
  await notes();
  await user.type(body(), "{Control>}{Enter}{/Control}");
  await waitFor(async () => expect((await real.notes(1)).map((n) => n.body)).toEqual(["черновик"]));
  await openCategory(user, "Почта");
  await notes();
  expect(body().value).toBe("");
});

test("the program does not say that it never uses the network", async () => {
  const { user } = await start();
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "О программе" }));
  expect(screen.queryByText(/не обращается в сеть/)).toBeNull();
  expect(screen.getByText(/В сеть она выходит за обновлениями и для связи ваших компьютеров/)).toBeTruthy();
});

test("colors have names and are walked with arrows", async () => {
  const { user, real, anna } = await start();
  await user.click(square("anna"));
  expect(screen.getAllByRole("menuitem").filter((x) => /#|color/.test(x.getAttribute("aria-label")!))).toEqual([]);
  await user.keyboard("{ArrowRight}{ArrowRight}{ArrowDown}{ArrowLeft}");
  expect(document.activeElement!.getAttribute("aria-label")).toBe("Фиолетовый");
  await user.keyboard("{Enter}");
  await waitFor(async () => expect((await real.profile(anna.id)).color).toBe("#8b5cf6"));
});

test("a new set of passwords with only a name is saved too, an untouched one is not", async () => {
  const { user, real, anna } = await start();
  await openCategory(user, "Видео");
  const open = async () => user.click(await screen.findByRole("button", { name: "Пароли anna@example.com" }));
  await open();
  await user.click(await screen.findByRole("button", { name: "Добавить набор" }));
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await real.creds(anna.id)).toHaveLength(1);
  await open();
  await user.click(await screen.findByRole("button", { name: "Добавить набор" }));
  const label = screen.getAllByRole("textbox", { name: "Название набора" })[1]!;
  await user.clear(label);
  await user.type(label, "Рабочий вход");
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(async () => expect((await real.creds(anna.id)).map((c) => c.label)).toEqual(["Основной", "Рабочий вход"]));
});

test("a password is copied only for a while", async () => {
  const { user, desktop } = await start();
  await openCategory(user, "Видео");
  await user.click(await screen.findByRole("button", { name: "Пароли anna@example.com" }));
  await user.click(await screen.findByRole("button", { name: "Скопировать Пароль" }));
  expect(desktop.copySecret).toHaveBeenCalledWith("demo-secret");
});

test("a profile may get the address of another one only after a warning", async () => {
  const { user, real, bob } = await start();
  const other = await real.createWorkspace("Вторая");
  await real.createProfile({ workspaceId: other.id, email: "far@example.com" });
  await user.click(within(row("bob")).getByText("bob@example.com"));
  const name = screen.getByLabelText("Почта или название");
  await user.clear(name);
  await user.type(name, "far@example.com{Enter}");
  expect(await screen.findByText(/уже есть: № 4/)).toBeTruthy();
  expect((await real.profile(bob.id)).email).toBe("bob@example.com");
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(async () => expect((await real.profile(bob.id)).email).toBe("far@example.com"));
});

test("a click beside a window does not throw away what was typed", async () => {
  const { user } = await start();
  const cases: [() => Promise<unknown>, string][] = [
    [() => user.click(screen.getByRole("button", { name: "Новый профиль" })), "Почта или название"],
    [() => user.click(screen.getByRole("button", { name: "Новая категория" })), "Название"],
    [() => user.click(screen.getByRole("button", { name: "Новая папка" })), "Название"],
  ];
  for (const [open, field] of cases) {
    await open();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull(); // nothing typed, nothing asked
    await open();
    await user.type(screen.getByLabelText(field), "x");
    await user.keyboard("{Escape}");
    await user.click(screen.getAllByRole("button", { name: "Отмена" }).at(-1)!);
    expect((screen.getByLabelText(field) as HTMLInputElement).value).toBe("x");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Не сохранять" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
});

test("the menu of a category and of a folder has a button, and they change places", async () => {
  const { user, real, mail, video } = await start();
  const one = await real.createFolder({ name: "Первая" }), two = await real.createFolder({ name: "Вторая" });
  await user.click(await screen.findByRole("button", { name: "Действия: Почта" }));
  expect(screen.queryByRole("menuitem", { name: "Выше" })).toBeNull(); // the first one
  await user.click(screen.getByRole("menuitem", { name: "Ниже" }));
  await waitFor(async () => expect((await real.categories()).map((c) => c.id)).toEqual([video.id, mail.id]));
  await user.click(await screen.findByRole("button", { name: "Действия: Вторая" }));
  await user.click(screen.getByRole("menuitem", { name: "Выше" }));
  await waitFor(async () => expect((await real.folders()).map((f) => f.id)).toEqual([two.id, one.id]));
});

test("profiles change places without a mouse", async () => {
  const { user } = await start();
  expect(rows()).toEqual(["anna", "bob", "cora"]);
  screen.getByRole("button", { name: "Порядок: anna@example.com" }).focus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("menuitem", { name: "Ниже" }));
  await waitFor(() => expect(rows()).toEqual(["bob", "anna", "cora"]));
});

test("a category gives its picture back and takes another color", async () => {
  const { user, real, mail } = await start();
  await real.updateCategory(mail.id, { icon: "data:image/png;base64,iVBORw0KGgo=" });
  await user.click(await screen.findByRole("button", { name: "Действия: Почта" }));
  await user.click(screen.getByRole("menuitem", { name: "Сменить" }));
  await user.click(await screen.findByRole("button", { name: "Убрать картинку" }));
  await user.click(screen.getByRole("button", { name: "Коричневый" }));
  await user.click(screen.getByRole("button", { name: "Сохранить" }));
  await waitFor(async () => expect((await real.categories()).find((c) => c.id === mail.id)).toMatchObject({ icon: null, color: "#b0713f" }));
});

test("a closed notice about a version does not come back, the next version is told about", async () => {
  const desktop = makeDesktop();
  const say = (version: string) => desktop.updates.mockResolvedValue({ configured: true, version: "0.1.0", installed: true, latest: { version, notes: "" }, progress: null });
  say("0.2.0");
  const { user, real, api } = await start(desktop);
  await user.click(within((await screen.findByText(/Вышла версия 0.2.0/)).closest<HTMLElement>(".only-bar")!).getByRole("button", { name: "Закрыть" }));
  await waitFor(async () => expect((await real.settings()).skip).toBe("0.2.0"));
  cleanup();
  await show(api, desktop);
  expect(screen.queryByText(/Вышла версия/)).toBeNull();
  cleanup();
  say("0.3.0");
  await show(api, desktop);
  expect(await screen.findByText(/Вышла версия 0.3.0/)).toBeTruthy();
});

test("the search for new versions can be switched off", async () => {
  const desktop = makeDesktop();
  desktop.updates.mockResolvedValue({ configured: true, version: "0.9.9", installed: true, latest: null, progress: null });
  const { user, api } = await start(desktop);
  await waitFor(() => expect(desktop.checkUpdate).toHaveBeenCalledTimes(1));
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "О программе" }));
  expect(await screen.findByText("0.9.9")).toBeTruthy(); // of the program itself
  await user.click(screen.getByRole("switch", { name: "Искать новые версии" }));
  await waitFor(async () => expect((await api.settings()).updates).toBe(false));
  cleanup();
  desktop.checkUpdate.mockClear();
  await show(api, desktop);
  await new Promise((r) => setTimeout(r, 50));
  expect(desktop.checkUpdate).not.toHaveBeenCalled();
});

test("when the data cannot be read, the window says so and offers to try again", async () => {
  const { api, real } = makeApi();
  await seed(real);
  vi.spyOn(real, "workspaces").mockImplementation(fails("invalid"));
  const bm = { api, desktop: makeDesktop(), onSave: () => () => {}, window: { minimize() {}, maximize() {}, stay() {}, close() {}, onClosing: () => () => {} }, platform: "desktop" as const };
  render(<App bm={bm} />);
  expect(await screen.findByRole("button", { name: /снова|ещё раз|Повторить/i })).toBeTruthy();
});

test("a profile whose files stayed on another computer can be started anew, after a question", async () => {
  const desktop = makeDesktop();
  desktop.openProfile.mockImplementation(async (_, anew) => { if (!anew) throw new AppError("files-away"); });
  const { user, bob } = await start(desktop);
  await user.click(within(row("bob")).getByRole("button", { name: "Открыть" }));
  expect(await screen.findByText(/войти .* заново/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Начать заново" }));
  expect(desktop.openProfile).toHaveBeenLastCalledWith(bob.id, true);
});

test("while the profiles are moving nothing is said about sizes", async () => {
  const desktop = makeDesktop();
  Object.assign(desktop.place$, { moving: true, used: null, free: null });
  const { user } = await start(desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Хранение" }));
  expect(await screen.findByRole("button", { name: "Выбрать" })).toBeTruthy();
  expect(screen.queryByText(/NaN|0 МБ/)).toBeNull();
});

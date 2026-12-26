// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { errorText } from "../src/app/state.tsx";
import { makeApi, makeDesktop, seed, show } from "./setup.tsx";

async function openPage(desktop = makeDesktop()) {
  const { api } = makeApi();
  await seed(api);
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "ИИ-агенты" }));
  const main = await screen.findByRole("switch", { name: "Разрешить агентам работать" });
  return { user, desktop, main };
}

test("agents are switched on only after an explanation", async () => {
  const { user, desktop, main } = await openPage();
  expect(main.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "Расширение в браузере", hidden: true }).closest("[inert]")).toBeTruthy();
  await user.click(main);
  expect(desktop.setAgents).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Разрешить" }));
  expect(desktop.setAgents).toHaveBeenCalledWith({ on: true });
  expect(await screen.findByText("Включено, порт 17840")).toBeTruthy();
  await user.click(main);
  expect(desktop.setAgents).toHaveBeenLastCalledWith({ on: false });
});

test("the key is hidden until asked, and a new one is made after a question", async () => {
  const { user, desktop, main } = await openPage();
  await user.click(main);
  await user.click(screen.getByRole("button", { name: "Разрешить" }));
  expect(desktop.agentKey).not.toHaveBeenCalled();
  await user.click(await screen.findByRole("button", { name: "Показать" }));
  expect(await screen.findByText("demo-key-1")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Скрыть" }));
  expect(screen.queryByText("demo-key-1")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Новый ключ" }));
  expect(desktop.newAgentKey).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Сменить ключ" }));
  expect(desktop.newAgentKey).toHaveBeenCalled();
});

test("copies ready settings for an agent", async () => {
  const { user, main, desktop } = await openPage();
  await user.click(main);
  await user.click(screen.getByRole("button", { name: "Разрешить" }));
  await user.click(await screen.findByRole("button", { name: "Скопировать настройку" }));
  expect(desktop.copySecret).toHaveBeenCalledWith("demo setup"); // the key is inside
});

test("says when the port is taken", async () => {
  const desktop = makeDesktop();
  desktop.agents.mockResolvedValue({ on: true, port: null, error: "port-busy", extension: true, api: false, kept: [] });
  await openPage(desktop);
  expect(screen.getByText("Порт занят другой программой. Выключите и включите агентов: программа выберет другой.")).toBeTruthy();
});

test("the ad blocker is offered only when it is inside, and explains the open door", async () => {
  const { api } = makeApi();
  await seed(api);
  const desktop = makeDesktop();
  desktop.adblock.mockResolvedValue(false);
  const { user } = await show(api, desktop);
  await user.click(screen.getByRole("button", { name: "Настройки" }));
  await user.click(screen.getByRole("button", { name: "Общие" }));
  await user.click(await screen.findByRole("switch", { name: "Блокировать рекламу" }));
  expect(desktop.setAdblock).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Включить" }));
  expect(desktop.setAdblock).toHaveBeenCalledWith(true);
});

test("another trouble is not called a busy port", async () => {
  const desktop = makeDesktop();
  desktop.agents.mockResolvedValue({ on: true, port: null, error: "secrets-locked", extension: true, api: false, kept: [] });
  await openPage(desktop);
  expect(screen.queryByText(/Порт занят/)).toBeNull();
  expect(screen.getByText(errorText({ code: "secrets-locked" }))).toBeTruthy();
});

test("profiles kept by agents are shown and can be let go", async () => {
  const desktop = makeDesktop();
  desktop.agents.mockResolvedValue({ on: true, port: 17840, error: null, extension: true, api: false, kept: [3, 12] });
  const { user } = await openPage(desktop);
  expect(screen.getByText("№ 3, № 12")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Освободить" }));
  expect(desktop.setAgents).toHaveBeenCalledWith({ free: true });
  expect(screen.queryByText("№ 3, № 12")).toBeNull();
});

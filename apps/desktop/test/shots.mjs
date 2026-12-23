// Fills an empty temporary folder with made-up data and saves pictures of the screens: node shots.mjs <folder>
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.BM_ENTRY = "offscreen.mjs";
const { pause, run, until } = await import("./drive.mjs");

const out = process.argv[2];
if (!out) throw new Error("give a folder for the pictures");
mkdirSync(out, { recursive: true });

const fill = `{
  const a = bm.api, colors = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#a855f7"];
  await a.updateSettings({ lang: "ru", loose: true });
  const work = await a.createFolder({ name: "Работа", color: colors[0] }), home = await a.createFolder({ name: "Личное", color: colors[2] });
  const cats = [];
  for (const [name, f] of [["Почта", work], ["Видео", work], ["Реклама и продвижение", work], ["Покупки", home], ["Игры", home], ["Архив", null]]) cats.push(await a.createCategory({ name, folderId: f?.id ?? null, color: colors[cats.length % 5] }));
  const notes = ["Рабочая почта", "Канал про путешествия, выкладывать по пятницам", "", "Магазин", "Запасной", "Тесты рекламы", ""];
  const names = ["anna.work", "travel.channel", "shop", "backup.one", "ads.team", "games", "family", "music", "very.long.address.for.checking.the.width", "news", "studio", "photo", "books", "garden", "cars", "main"];
  for (let i = names.length - 1; i >= 0; i--) {
    const p = await a.createProfile({ workspaceId: 1, email: names[i] + "@example.com", note: notes[i % 7], kind: i === 5 ? "data" : "google", categoryIds: cats.filter((_, c) => (i + c) % 3 === 0).map((c) => c.id) });
    if (i % 4 === 1) await a.updateProfile(p.id, { color: colors[i % 5] });
    if (i === 0) {
      await a.setCategoryNote(p.id, cats[0].id, "Главный ящик для писем"); await a.setCategoryColor(p.id, cats[0].id, colors[1]);
      for (const c of [cats[0].id, null]) await a.saveCred({ profileId: p.id, categoryId: c, label: "Основной", fields: [{ name: "Логин", value: "anna", secret: false }, { name: "Пароль", value: "demo-secret", secret: true }] });
    }
  }
  for (const n of [{ title: "План на неделю", body: "Снять видео\\nОтветить на письма", pinned: true, color: colors[0] }, { title: "Идеи", body: "Новый формат" }, { title: "", body: "Купить чай" }]) await a.createNote({ workspaceId: 1, ...n });
}`;
const button = (text) => `[...document.querySelectorAll("button")].filter((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}) || b.getAttribute("aria-label") === ${JSON.stringify(text)}).at(-1).click()`;
const esc = `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`;

const dir = mkdtempSync(join(tmpdir(), "bm-shots-"));
try {
  await run(dir, async (evaluate, send) => {
    const wide = [];
    const shot = async (name, look = "light", [width, height] = [1100, 750]) => {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate(`{ document.documentElement.dataset.mode = "${look}"; }`);
      await pause(180);
      const over = await evaluate(`[...document.querySelectorAll(".app, .card-main, .session-head, .side-panel, .modal, .settings-dialog, .settings-scroll, .first-box, .sidebar, .row, .set-row")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className)`);
      if (over.length) wide.push(`${name} ${width}x${height}: ${[...new Set(over)].join(", ")}`);
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(out, `${name}-${width}-${look}.png`), Buffer.from(data, "base64"));
    };
    const sizes = [[1100, 750], [800, 650], [1920, 1000]];
    await until("the first page", () => evaluate("!!document.querySelector('.side-foot')"));
    await evaluate(fill);
    await send("Page.reload");
    await pause(500);
    await until("the list", () => evaluate("document.querySelectorAll('.list .row').length > 5"));
    for (const look of ["light", "dark"]) for (const size of sizes) await shot("list", look, size);
    await evaluate(`document.querySelector(".list .row .note").click()`); await shot("note"); await evaluate(`document.activeElement.blur()`);
    await evaluate(`document.querySelector(".list .row .swatch").click()`); await shot("colors"); await evaluate(`document.querySelector(".ctx-menu.colors .on").click()`);
    await evaluate(`document.querySelector(".list .row .who").click()`); await shot("profile"); await evaluate(esc);
    await evaluate(`[...document.querySelectorAll(".s-title")].find((e) => e.textContent === "Почта").click()`);
    await until("the category", () => evaluate("document.querySelector('.crumb-title').textContent === 'Почта' && !!document.querySelector('.keys.has')"));
    for (const look of ["light", "dark"]) await shot("category", look);
    await evaluate(`document.querySelector(".keys.has").click()`); await until("passwords", () => evaluate("!!document.querySelector('.cred-set')"));
    await shot("passwords"); await shot("passwords", "dark", [800, 650]); await evaluate(esc);
    await evaluate(button("Назначить профили")); await shot("assign", "light", [800, 650]); await evaluate(esc);
    await evaluate(button("Новая категория")); await shot("new-category"); await evaluate(esc);
    await evaluate(button("Генератор паролей")); await evaluate(button("Создать")); await shot("generator", "dark"); await evaluate(button("Генератор паролей"));
    await evaluate(button("Настройки"));
    for (const [page, name] of [["Общие", "general"], ["Оформление", "themes"], ["Хранение", "storage"], ["Устройства", "devices"], ["ИИ-агенты", "agents"], ["О программе", "about"]]) { await evaluate(button(page)); await shot(name); }
    await evaluate(esc);
    await evaluate(button("Заметки")); await shot("notes"); await shot("notes", "dark", [800, 650]);
    console.log(wide.length ? wide.join("\n") : "nothing sticks out");
  });
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}

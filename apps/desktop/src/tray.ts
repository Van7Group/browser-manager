import { join } from "node:path";
import { Menu, Tray } from "electron";

const TEXT = {
  en: ["Open Browser Manager", "Exit", "The program keeps working here. To close it, right-click the icon."],
  ru: ["Открыть Browser Manager", "Выход", "Программа работает дальше здесь. Чтобы закрыть её, нажмите на значок правой кнопкой."],
  uk: ["Відкрити Browser Manager", "Вихід", "Програма працює далі тут. Щоб закрити її, натисніть на значок правою кнопкою."],
  ro: ["Deschide Browser Manager", "Ieșire", "Programul continuă să lucreze aici. Pentru a-l închide, apasă pe pictogramă cu butonul din dreapta."],
} as const;

/** The icon by the clock. It lives while the program lives, so Windows never keeps a dead one. */
export function createTray(on: { open(): void; exit(): void }) {
  const tray = new Tray(join(import.meta.dirname, "icon.png"));
  let text: readonly string[] = TEXT.en;
  tray.setToolTip("Browser Manager");
  tray.on("click", on.open);
  return {
    setLang(lang: unknown) {
      text = TEXT[lang as keyof typeof TEXT] ?? TEXT.en;
      tray.setContextMenu(Menu.buildFromTemplate([{ label: text[0]!, click: on.open }, { type: "separator" }, { label: text[1]!, click: on.exit }]));
    },
    explain: () => tray.displayBalloon({ title: "Browser Manager", content: text[2]!, iconType: "info" }),
    destroy: () => tray.destroy(),
  };
}
